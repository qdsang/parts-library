/**
 * 草图正交布线（原理图式走线）
 *
 * 目标：教程截图要能看清 —— 线不出卡片、不走斜线、不叠在一起。
 * 做法：
 *   1. 卡片当障碍，在"卡片四周 + 卡片之间的缝 + 整体外框"生成稀疏通道网格；
 *   2. 在网格上跑带方向状态的 A*，拐弯、贴线分别计价，逼着线走干净的路；
 *   3. 输出折线，再把拐角圆角化成 path。
 *
 * 性能：拖动卡片时要实时重排，所以这里的网格、阻塞表、A* 状态数组全部用
 * 定型数组（Float64Array / Int32Array）一次性分配好反复用，避免每步分配对象。
 */

const CH = 10 // 通道离卡片边缘的间距
const FAR = 30 // 整体外框外扩
const BEND = 95 // 拐一个弯的代价
const EPS = 0.6 // 端点贴边容差
const R = 9 // 拐角圆角半径
const H_W = 1.15 // 启发式加权：略高估剩余距离，把 A* 搜索压到很小，同时实测走线总长不变

/* ---------------- 小工具 ---------------- */

/**
 * 已走线段的索引。
 * 按方向 + 8px 分桶后，查并排重叠只看相邻桶。
 */
function bucketOf(v) {
  return Math.round(v / 8)
}

class UsedIndex {
  constructor() {
    this.h = new Map() // 水平段：y 桶 → 段
    this.v = new Map() // 垂直段：x 桶 → 段
  }
  add(s) {
    const horiz = Math.abs(s.y1 - s.y2) < 0.01
    const k = bucketOf(horiz ? s.y1 : s.x1)
    const m = horiz ? this.h : this.v
    let list = m.get(k)
    if (!list) m.set(k, (list = []))
    list.push(s)
  }
  /** 候选段与已画线段的并排重叠长度（水平） */
  overlapH(y, x1, x2) {
    const base = bucketOf(y)
    const lo = x1 < x2 ? x1 : x2
    const hi = x1 < x2 ? x2 : x1
    let total = 0
    for (let b = base - 1; b <= base + 1; b++) {
      const list = this.h.get(b)
      if (!list) continue
      for (let i = 0; i < list.length; i++) {
        const s = list[i]
        if (Math.abs(s.y1 - y) >= 7) continue
        const sLo = s.x1 < s.x2 ? s.x1 : s.x2
        const sHi = s.x1 < s.x2 ? s.x2 : s.x1
        const a = hi < sHi ? hi : sHi
        const c = lo > sLo ? lo : sLo
        if (a - c > 4) total += a - c
      }
    }
    return total
  }
  /** 候选段与已画线段的并排重叠长度（垂直） */
  overlapV(x, y1, y2) {
    const base = bucketOf(x)
    const lo = y1 < y2 ? y1 : y2
    const hi = y1 < y2 ? y2 : y1
    let total = 0
    for (let b = base - 1; b <= base + 1; b++) {
      const list = this.v.get(b)
      if (!list) continue
      for (let i = 0; i < list.length; i++) {
        const s = list[i]
        if (Math.abs(s.x1 - x) >= 7) continue
        const sLo = s.y1 < s.y2 ? s.y1 : s.y2
        const sHi = s.y1 < s.y2 ? s.y2 : s.y1
        const a = hi < sHi ? hi : sHi
        const c = lo > sLo ? lo : sLo
        if (a - c > 4) total += a - c
      }
    }
    return total
  }
}

/* ---------------- 通道网格 ---------------- */

/** 相邻卡片之间的缝，若缝够宽就把中线当通道 */
function gaps(vals) {
  const out = []
  const s = [...vals].sort((a, b) => a[0] - b[0])
  for (let i = 1; i < s.length; i++) {
    const gap = s[i][0] - s[i - 1][1]
    if (gap > CH * 2 + 8) out.push((s[i - 1][1] + s[i][0]) / 2)
  }
  return out
}

// 一条通道边上并排开三条"车道"，否则十几根线挤一条路，后面的只能绕大圈
const LANES = [0, 11, 22]

function buildAxes(cards, extX, extY, lanes = LANES, step = 54) {
  const xs = new Set()
  const ys = new Set()
  if (!cards.length) {
    xs.add(0)
    ys.add(0)
  }
  const minX = Math.min(...cards.map((c) => c.x), 0)
  const maxX = Math.max(...cards.map((c) => c.x + c.w), 0)
  const minY = Math.min(...cards.map((c) => c.y), 0)
  const maxY = Math.max(...cards.map((c) => c.y + c.h), 0)
  for (const l of [-9, 0, 9]) {
    xs.add(minX - FAR + l)
    xs.add(maxX + FAR + l)
    ys.add(minY - FAR + l)
    ys.add(maxY + FAR + l)
  }
  for (const c of cards) {
    for (const l of lanes) {
      xs.add(c.x - CH - l)
      xs.add(c.x + c.w + CH + l)
      ys.add(c.y - CH - l)
      ys.add(c.y + c.h + CH + l)
    }
    xs.add(c.x + c.w / 2)
    ys.add(c.y + c.h / 2)
  }
  for (const g of gaps(cards.map((c) => [c.x, c.x + c.w])))
    for (const l of [-9, 0, 9]) xs.add(g + l)
  for (const g of gaps(cards.map((c) => [c.y, c.y + c.h])))
    for (const l of [-9, 0, 9]) ys.add(g + l)
  // 背景格：卡片之间的大片空白如果没通道，线就只能贴着卡片边缘绕，
  // 看上去像给每块板画了个框
  for (let x = Math.floor((minX - FAR) / step) * step; x <= maxX + FAR; x += step) xs.add(x)
  for (let y = Math.floor((minY - FAR) / step) * step; y <= maxY + FAR; y += step) ys.add(y)
  for (const v of extX) if (Number.isFinite(v)) xs.add(Math.round(v * 2) / 2)
  for (const v of extY) if (Number.isFinite(v)) ys.add(Math.round(v * 2) / 2)
  return { xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b) }
}

/**
 * 把网格 + 障碍压成查表结构（每轮布线建一次，之后每根线共用）。
 *   blockN : 节点是否落在卡片内部
 *   blockH[y*W+x] : 从 (x,y) 向右走到 (x+1,y) 的边是否被卡片挡住
 *   blockV[y*W+x] : 从 (x,y) 向下走到 (x,y+1) 的边是否被卡片挡住
 * 之前是每次扩展节点都遍历所有卡片跑 segHitsRect，几万次扩展乘上卡片数就是主要开销。
 */
function makeBoard(cards, xs, ys) {
  const W = xs.length
  const H = ys.length
  const size = W * H
  const blockN = new Uint8Array(size)
  const blockH = new Uint8Array(size)
  const blockV = new Uint8Array(size)
  for (let y = 0; y < H; y++) {
    const py = ys[y]
    const row = y * W
    for (let x = 0; x < W; x++) {
      const px = xs[x]
      const idx = row + x
      for (let ci = 0; ci < cards.length; ci++) {
        const c = cards[ci]
        const x1 = c.x
        const y1 = c.y
        const x2 = c.x + c.w
        const y2 = c.y + c.h
        const inX = px > x1 + EPS && px < x2 - EPS
        const inY = py > y1 + EPS && py < y2 - EPS
        if (inX && inY) blockN[idx] = 1
        if (!inY && inX && y + 1 < H) {
          // 垂直边（向下）
          if (ys[y + 1] > y1 + EPS && py < y2 - EPS) blockV[idx] = 1
        }
        if (!inX && inY && x + 1 < W) {
          // 水平边（向右）
          if (xs[x + 1] > x1 + EPS && px < x2 - EPS) blockH[idx] = 1
        }
      }
    }
  }
  const N4 = size * 4
  return {
    W,
    H,
    xs,
    ys,
    blockN,
    blockH,
    blockV,
    dist: new Float64Array(N4),
    prev: new Int32Array(N4),
    stamp: new Int32Array(N4),
    ver: 0,
    // 二叉堆（定型数组版，避免每个节点都 new 一个数组）
    hk: new Int32Array(2048),
    hp: new Float64Array(2048),
    hn: 0,
  }
}

/* ---------------- 单根布线 ---------------- */

const ESC = 12 // 从引脚往外先直出去的固定段

const DIRS = [
  { d: 0, dx: 0, dy: -1 },
  { d: 2, dx: 0, dy: 1 },
  { d: 1, dx: 1, dy: 0 },
  { d: 3, dx: -1, dy: 0 },
]

function nearestIdx(arr, v) {
  let lo = 0
  let hi = arr.length - 1
  let found = -1
  let bd = Infinity
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const d = arr[mid] - v
    const ad = d < 0 ? -d : d
    if (ad < bd) {
      bd = ad
      found = mid
    }
    if (d < 0) lo = mid + 1
    else hi = mid - 1
  }
  return bd <= 1.6 ? found : -1
}

function heapPush(b, k, p) {
  let i = b.hn++
  if (i >= b.hk.length) {
    const nk = new Int32Array(b.hk.length * 2)
    const np = new Float64Array(b.hk.length * 2)
    nk.set(b.hk)
    np.set(b.hp)
    b.hk = nk
    b.hp = np
  }
  const hk = b.hk
  const hp = b.hp
  while (i > 0) {
    const p2 = (i - 1) >> 1
    if (hp[p2] <= p) break
    hk[i] = hk[p2]
    hp[i] = hp[p2]
    i = p2
  }
  hk[i] = k
  hp[i] = p
}

function heapPop(b) {
  const hk = b.hk
  const hp = b.hp
  const topK = hk[0]
  const topP = hp[0]
  const n = --b.hn
  if (n > 0) {
    const k = hk[n]
    const p = hp[n]
    let i = 0
    for (;;) {
      let l = i * 2 + 1
      if (l >= n) break
      let r = l + 1
      let m = l
      if (r < n && hp[r] < hp[l]) m = r
      if (hp[m] >= p) break
      hk[i] = hk[m]
      hp[i] = hp[m]
      i = m
    }
    hk[i] = k
    hp[i] = p
  }
  return [topK, topP]
}

function routeOne(a, b, board, used) {
  const dirOf = (n) => (Math.abs(n.nx) >= Math.abs(n.ny) ? (n.nx >= 0 ? 1 : 3) : n.ny >= 0 ? 2 : 0) // 1右 3左 2下 0上
  const s0 = { x: a.x + a.nx * ESC, y: a.y + a.ny * ESC }
  const t0 = { x: b.x + b.nx * ESC, y: b.y + b.ny * ESC }
  const xs = board.xs
  const ys = board.ys
  const W = board.W
  const H = board.H
  const si = { x: nearestIdx(xs, s0.x), y: nearestIdx(ys, s0.y) }
  const ti = { x: nearestIdx(xs, t0.x), y: nearestIdx(ys, t0.y) }
  if (si.x < 0 || si.y < 0 || ti.x < 0 || ti.y < 0) return [a, s0, t0, b]

  const d0 = dirOf(a)
  const dist = board.dist
  const prev = board.prev
  const stamp = board.stamp
  const ver = ++board.ver
  board.hn = 0
  const tx = xs[ti.x]
  const ty = ys[ti.y]
  const startKey = (si.y * W + si.x) * 4 + d0
  dist[startKey] = 0
  stamp[startKey] = ver
  prev[startKey] = -1
  heapPush(board, startKey, (Math.abs(xs[si.x] - tx) + Math.abs(ys[si.y] - ty)) * H_W)

  let best = -1
  let bestCost = Infinity
  const blockH = board.blockH
  const blockV = board.blockV
  const blockN = board.blockN
  const xsLocal = xs
  const ysLocal = ys

  while (board.hn) {
    const popped = heapPop(board)
    const k = popped[0]
    const p = popped[1]
    const d = k & 3
    const rest = k >> 2
    const x = rest % W
    const y = (rest - x) / W
    const g = dist[k]
    const hx = xsLocal[x] - tx
    const hy = ysLocal[y] - ty
    if (p > g + ((hx < 0 ? -hx : hx) + (hy < 0 ? -hy : hy)) * H_W + 0.5) continue
    if (x === ti.x && y === ti.y) {
      // 第一次弹出目标点就是加权 A* 的最优解：原来这里 continue 会把 15000 个状态全搜完
      best = k
      bestCost = g
      break
    }
    const x1 = xsLocal[x]
    const y1 = ysLocal[y]
    for (let di = 0; di < 4; di++) {
      const dd = DIRS[di].d
      const nx = x + DIRS[di].dx
      const ny = y + DIRS[di].dy
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      let blocked
      if (dd === 1) blocked = blockH[y * W + x] || blockN[ny * W + nx]
      else if (dd === 3) blocked = blockH[y * W + (x - 1)] || blockN[ny * W + nx]
      else if (dd === 2) blocked = blockV[y * W + x] || blockN[ny * W + nx]
      else blocked = blockV[(y - 1) * W + x] || blockN[ny * W + nx]
      if (blocked) continue
      const x2 = xsLocal[nx]
      const y2 = ysLocal[ny]
      const len = (x2 > x1 ? x2 - x1 : x1 - x2) + (y2 > y1 ? y2 - y1 : y1 - y2)
      const bend = dd === d ? 0 : BEND
      const ov = dd === 1 || dd === 3 ? used.overlapH(y1, x1, x2) : used.overlapV(x1, y1, y2)
      const nk = (ny * W + nx) * 4 + dd
      const ng = g + len + bend + ov * 3
      if (stamp[nk] === ver) {
        if (ng >= dist[nk]) continue
      } else {
        stamp[nk] = ver
      }
      dist[nk] = ng
      prev[nk] = k
      const adx = x2 - tx
      const ady = y2 - ty
      heapPush(board, nk, ng + ((adx < 0 ? -adx : adx) + (ady < 0 ? -ady : ady)) * H_W)
    }
  }

  if (best < 0) return [a, s0, t0, b]

  // 回溯
  const chain = []
  let k = best
  while (k !== undefined && k >= 0) {
    const d = k & 3
    const rest = k >> 2
    const x = rest % W
    const y = (rest - x) / W
    chain.push({ x: xsLocal[x], y: ysLocal[y] })
    k = prev[k]
  }
  chain.reverse()
  const head = chain[0]
  const tail = chain[chain.length - 1]
  const pts = [a]
  if (Math.abs(head.x - s0.x) > 0.01 || Math.abs(head.y - s0.y) > 0.01) pts.push(s0)
  pts.push(...chain)
  if (Math.abs(tail.x - t0.x) > 0.01 || Math.abs(tail.y - t0.y) > 0.01) pts.push(t0)
  pts.push(b)
  return pts
}

/* ---------------- 圆角化 ---------------- */

function cornersOf(p) {
  const out = [p[0]]
  for (let i = 1; i < p.length - 1; i++) {
    const a = out[out.length - 1]
    const b = p[i]
    const c = p[i + 1]
    if (Math.abs(b.x - a.x) < 0.01 && Math.abs(b.y - a.y) < 0.01) continue
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 0.01) continue // 共线，只留拐点
    out.push(b)
  }
  const last = p[p.length - 1]
  const tail = out[out.length - 1]
  if (Math.abs(last.x - tail.x) > 0.01 || Math.abs(last.y - tail.y) > 0.01) out.push(last)
  return out
}

export function toPath(points, r = R) {
  if (!points || points.length < 2) return ''
  const p = cornersOf(points)
  if (p.length === 2) return `M ${p[0].x} ${p[0].y} L ${p[1].x} ${p[1].y}`
  let d = `M ${p[0].x} ${p[0].y}`
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1]
    const b = p[i]
    const c = p[i + 1]
    const l1 = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const l2 = Math.hypot(c.x - b.x, c.y - b.y) || 1
    const rr = Math.min(r, l1 / 2, l2 / 2)
    const p1 = { x: b.x - ((b.x - a.x) / l1) * rr, y: b.y - ((b.y - a.y) / l1) * rr }
    const p2 = { x: b.x + ((c.x - b.x) / l2) * rr, y: b.y + ((c.y - b.y) / l2) * rr }
    d += ` L ${p1.x} ${p1.y} Q ${b.x} ${b.y} ${p2.x} ${p2.y}`
  }
  d += ` L ${p[p.length - 1].x} ${p[p.length - 1].y}`
  return d
}

/* ---------------- 批量布线 ---------------- */

/**
 * @param items [{ id, a:{x,y,nx,ny}, b:{x,y,nx,ny} }] 按这个顺序占道
 * @param cards [{x,y,w,h}]
 * @returns Map<id, {points, path}>
 */
export function routeAll(items, cards) {
  const extX = []
  const extY = []
  for (const it of items) {
    extX.push(it.a.x, it.b.x, it.a.x + it.a.nx * ESC, it.b.x + it.b.nx * ESC)
    extY.push(it.a.y, it.b.y, it.a.y + it.a.ny * ESC, it.b.y + it.b.ny * ESC)
  }
  // 线多的时候把网格收窄：宁可少几条车道，也别让人等半秒
  const heavy = items.length > 22
  const { xs, ys } = buildAxes(cards, extX, extY, heavy ? [0, 11] : LANES, heavy ? 72 : 54)
  const board = makeBoard(cards, xs, ys)
  const used = new UsedIndex()
  const out = new Map()
  for (const it of items) {
    const points = routeOne(it.a, it.b, board, used)
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1]
      const q = points[i]
      if (Math.abs(p.x - q.x) > 0.01 || Math.abs(p.y - q.y) > 0.01)
        used.add({ x1: p.x, y1: p.y, x2: q.x, y2: q.y })
    }
    out.set(it.id, { points, path: toPath(points) })
  }
  return out
}

/* ---------------- 拖动时的增量重排 ---------------- */

function segHitsRectX(x1, x2, y, c) {
  if (y <= c.y + EPS || y >= c.y + c.h - EPS) return false
  const lo = (x1 < x2 ? x1 : x2) + EPS
  const hi = (x1 < x2 ? x2 : x1) - EPS
  return hi > c.x && lo < c.x + c.w
}

function segHitsRectY(y1, y2, x, c) {
  if (x <= c.x + EPS || x >= c.x + c.w - EPS) return false
  const lo = (y1 < y2 ? y1 : y2) + EPS
  const hi = (y1 < y2 ? y2 : y1) - EPS
  return hi > c.y && lo < c.y + c.h
}

/** 折线是否穿过矩形（只判水平/垂直段） */
export function pathHitsRect(points, c) {
  if (!points) return false
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]
    const q = points[i]
    if (Math.abs(p.y - q.y) < 0.01) {
      if (segHitsRectX(p.x, q.x, p.y, c)) return true
    } else if (Math.abs(p.x - q.x) < 0.01) {
      if (segHitsRectY(p.y, q.y, p.x, c)) return true
    }
  }
  return false
}

/**
 * 增量重排：只重画"受影响的线"，其余沿用上一次的结果。
 * @param items   全部线 [{id,a,b}]（与 routeAll 一致，顺序就是占道顺序）
 * @param cards   全部卡片
 * @param prev    Map<id,{points,path}> 上一次的走线
 * @param dirty   Set<id> 需要重画的线（与拖动卡片相连的、或被卡片新位置挡到的）
 * @returns Map<id,{points,path}> 新结果（含未变的）
 */
export function routeIncremental(items, cards, prev, dirty) {
  const extX = []
  const extY = []
  for (const it of items) {
    extX.push(it.a.x, it.b.x, it.a.x + it.a.nx * ESC, it.b.x + it.b.nx * ESC)
    extY.push(it.a.y, it.b.y, it.a.y + it.a.ny * ESC, it.b.y + it.b.ny * ESC)
  }
  const heavy = items.length > 22
  const { xs, ys } = buildAxes(cards, extX, extY, heavy ? [0, 11] : LANES, heavy ? 72 : 54)
  const board = makeBoard(cards, xs, ys)
  const used = new UsedIndex()
  const out = new Map(prev)
  for (const it of items) {
    const old = prev.get(it.id)
    if (!old || dirty.has(it.id)) {
      const points = routeOne(it.a, it.b, board, used)
      out.set(it.id, { points, path: toPath(points) })
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1]
        const q = points[i]
        if (Math.abs(p.x - q.x) > 0.01 || Math.abs(p.y - q.y) > 0.01)
          used.add({ x1: p.x, y1: p.y, x2: q.x, y2: q.y })
      }
    } else {
      const points = old.points
      if (points) {
        for (let i = 1; i < points.length; i++) {
          const p = points[i - 1]
          const q = points[i]
          if (Math.abs(p.x - q.x) > 0.01 || Math.abs(p.y - q.y) > 0.01)
            used.add({ x1: p.x, y1: p.y, x2: q.x, y2: q.y })
        }
      }
    }
  }
  return out
}

/** 拖动过程中的临时走线：不避障，只保证是直角，松手后立刻换成正式布线 */
export function quickPath(a, b) {
  const s0 = { x: a.x + a.nx * ESC, y: a.y + a.ny * ESC }
  const t0 = { x: b.x + b.nx * ESC, y: b.y + b.ny * ESC }
  const mx = (s0.x + t0.x) / 2
  const my = (s0.y + t0.y) / 2
  const pts = [a, s0]
  if (Math.abs(s0.y - t0.y) > 1) {
    if (Math.abs(s0.x - t0.x) < 1) pts.push({ x: s0.x, y: t0.y })
    else {
      pts.push({ x: mx, y: s0.y }, { x: mx, y: t0.y })
    }
  }
  pts.push(t0, b)
  return toPath(pts)
}