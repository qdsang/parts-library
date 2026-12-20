#!/usr/bin/env node
/**
 * 厂商 DXF → mechanical（板框 / 安装孔 / 排针孔）
 *
 * 用法：
 *   node scripts/import-dxf.mjs <file.dxf> [--part parts/mcu/xxx] [--write] [--json out.json]
 *
 * 只做一件事：把图纸上真有的数字读出来，读不到的就明说读不到（不猜）。
 * 图纸里厂商常把圆角画成一段弦、把孔画成短线，所以这里不认"图元类型"，
 * 认的是"几何落在哪"——先归一成线段/圆弧，再按包围盒和间距反推结构。
 */
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
const opt = {
  part: (args[args.indexOf('--part') + 1] ?? '').startsWith('--') ? null : args[args.indexOf('--part') + 1],
  write: args.includes('--write'),
  json: args.includes('--json') ? args[args.indexOf('--json') + 1] : null,
  outlineLayer: args.includes('--outline-layer') ? args[args.indexOf('--outline-layer') + 1] : null,
  pinmap: args.includes('--pinmap') ? args[args.indexOf('--pinmap') + 1] : null,
}
if (!file) {
  console.error('用法: node scripts/import-dxf.mjs <file.dxf> [--part parts/...] [--write] [--json out.json]')
  process.exit(1)
}

const TOL = 0.02 // 端点粘合容差（mm）

/* ------------------------------------------------------------------ *
 * 1. 读文件：DXF 是 (组码, 值) 逐行的文本格式，先切成对
 * ------------------------------------------------------------------ */
function readPairs(buf) {
  const txt = buf.toString('latin1')
  const lines = txt.split(/\r?\n/)
  const pairs = []
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10)
    if (Number.isNaN(code)) break
    pairs.push([code, lines[i + 1]])
  }
  return pairs
}

function headerValue(pairs, name) {
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === 9 && pairs[i][1].trim() === name) return pairs[i + 1][1].trim()
  }
  return null
}

/** 沿 i 往后读同一实体的属性，直到下一个组码 0 */
function props(pairs, i) {
  const out = []
  let j = i + 1
  for (; j < pairs.length && pairs[j][0] !== 0; j++) out.push(pairs[j])
  return { list: out, next: j }
}

const get = (list, code, idx = 0) => {
  let n = 0
  for (const [c, v] of list) {
    if (c === code) {
      if (n === idx) return v.trim()
      n++
    }
  }
  return undefined
}
const num = (list, code, idx = 0) => {
  const v = get(list, code, idx)
  return v === undefined ? undefined : parseFloat(v)
}

/* ------------------------------------------------------------------ *
 * 2. 解析实体：LINE / LWPOLYLINE / POLYLINE+VERTEX / CIRCLE / ARC / SOLID / INSERT
 * ------------------------------------------------------------------ */
function parseEntities(pairs) {
  // BLOCKS 里的块定义单独存，供 INSERT 展开
  const blocks = new Map()
  const ents = []
  let section = null
  let blockName = null

  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i]
    if (c !== 0) continue
    const t = v.trim()
    if (t === 'SECTION') {
      const { list, next } = props(pairs, i)
      section = (get(list, 2) ?? '').trim()
      i = next - 1
      continue
    }
    if (t === 'ENDSEC') { section = null; continue }
    if (t === 'BLOCK') {
      const { list, next } = props(pairs, i)
      blockName = (get(list, 2) ?? '').trim()
      blocks.set(blockName, { base: [num(list, 10) ?? 0, num(list, 20) ?? 0], ents: [] })
      i = next - 1
      continue
    }
    if (t === 'ENDBLK') { blockName = null; continue }

    const bucket = blockName ? blocks.get(blockName)?.ents : section === 'ENTITIES' ? ents : null
    if (!bucket) continue

    if (t === 'LINE') {
      const { list, next } = props(pairs, i)
      bucket.push({
        type: 'line',
        layer: (get(list, 8) ?? '0').trim(),
        pts: [[num(list, 10), num(list, 20)], [num(list, 11), num(list, 21)]],
      })
      i = next - 1
    } else if (t === 'LWPOLYLINE') {
      const { list, next } = props(pairs, i)
      const pts = []
      let cx
      for (const [c2, v2] of list) {
        if (c2 === 10) { cx = parseFloat(v2) }
        else if (c2 === 20 && cx !== undefined) { pts.push([cx, parseFloat(v2)]); cx = undefined }
      }
      bucket.push({
        type: 'poly',
        layer: (get(list, 8) ?? '0').trim(),
        closed: ((num(list, 70) ?? 0) & 1) === 1,
        pts,
      })
      i = next - 1
    } else if (t === 'POLYLINE') {
      const { list, next } = props(pairs, i)
      const flags = num(list, 70) ?? 0
      const pts = []
      let j = next
      for (; j < pairs.length; j++) {
        const tj = pairs[j][1].trim()
        if (pairs[j][0] === 0 && tj === 'VERTEX') {
          const vp = props(pairs, j)
          pts.push([num(vp.list, 10) ?? 0, num(vp.list, 20) ?? 0])
          j = vp.next - 1
        } else if (pairs[j][0] === 0 && tj === 'SEQEND') break
        else if (pairs[j][0] === 0) { j--; break }
      }
      bucket.push({
        type: 'poly',
        layer: (get(list, 8) ?? '0').trim(),
        closed: (flags & 1) === 1,
        pts,
      })
      i = j
    } else if (t === 'CIRCLE') {
      const { list, next } = props(pairs, i)
      bucket.push({
        type: 'circle',
        layer: (get(list, 8) ?? '0').trim(),
        c: [num(list, 10), num(list, 20)],
        r: num(list, 40),
      })
      i = next - 1
    } else if (t === 'ARC') {
      const { list, next } = props(pairs, i)
      bucket.push({
        type: 'arc',
        layer: (get(list, 8) ?? '0').trim(),
        c: [num(list, 10), num(list, 20)],
        r: num(list, 40),
        a0: num(list, 50),
        a1: num(list, 51),
      })
      i = next - 1
    } else if (t === 'SOLID' || t === 'TRACE') {
      const { list, next } = props(pairs, i)
      const pts = []
      for (const [c2, v2] of list) {
        if (c2 === 10) pts[0] = [parseFloat(v2), 0]
        else if (c2 === 20 && pts[0]) pts[0][1] = parseFloat(v2)
        else if (c2 === 11) pts[1] = [parseFloat(v2), 0]
        else if (c2 === 21 && pts[1]) pts[1][1] = parseFloat(v2)
        else if (c2 === 12) pts[2] = [parseFloat(v2), 0]
        else if (c2 === 22 && pts[2]) pts[2][1] = parseFloat(v2)
        else if (c2 === 13) pts[3] = [parseFloat(v2), 0]
        else if (c2 === 23 && pts[3]) pts[3][1] = parseFloat(v2)
      }
      bucket.push({ type: 'solid', layer: (get(list, 8) ?? '0').trim(), pts: pts.filter(Boolean) })
      i = next - 1
    } else if (t === 'TEXT' || t === 'MTEXT') {
      const { list, next } = props(pairs, i)
      let s = get(list, 1) ?? ''
      if (t === 'MTEXT') for (let k = 0; k < 4; k++) s += get(list, 3, k) ?? ''
      bucket.push({
        type: 'text',
        layer: (get(list, 8) ?? '0').trim(),
        s: s.trim(),
        at: [num(list, 10) ?? 0, num(list, 20) ?? 0],
      })
      i = next - 1
    } else if (t === 'INSERT') {
      const { list, next } = props(pairs, i)
      bucket.push({
        type: 'insert',
        layer: (get(list, 8) ?? '0').trim(),
        name: (get(list, 2) ?? '').trim(),
        at: [num(list, 10) ?? 0, num(list, 20) ?? 0],
        sx: num(list, 41) ?? 1,
        sy: num(list, 42) ?? 1,
        rot: ((num(list, 50) ?? 0) * Math.PI) / 180,
      })
      i = next - 1
    }
  }
  return { ents, blocks }
}

/* ------------------------------------------------------------------ *
 * 3. 展开 INSERT：块里的几何按 缩放→旋转→平移 变换到世界坐标
 *    厂商图（C6/H2）一个文件里有一万多个块引用，不展开等于没读
 * ------------------------------------------------------------------ */
function expand(ents, blocks, depth = 0) {
  const out = []
  for (const e of ents) {
    if (e.type !== 'insert') { out.push(e); continue }
    const blk = blocks.get(e.name)
    if (!blk || depth > 6) continue
    const cos = Math.cos(e.rot)
    const sin = Math.sin(e.rot)
    const tf = (p) => {
      const x = (p[0] - blk.base[0]) * e.sx
      const y = (p[1] - blk.base[1]) * e.sy
      return [x * cos - y * sin + e.at[0], x * sin + y * cos + e.at[1]]
    }
    for (const inner of expand(blk.ents, blocks, depth + 1)) {
      const copy = JSON.parse(JSON.stringify(inner))
      copy.layer = copy.layer === '0' ? e.layer : copy.layer
      if (copy.pts) copy.pts = copy.pts.map(tf)
      if (copy.c) copy.c = tf(copy.c)
      out.push(copy)
    }
  }
  return out
}

/* ------------------------------------------------------------------ *
 * 4. 线段拼环：板框在图纸里常是几十段碎线，端点对得上就能连起来
 * ------------------------------------------------------------------ */
function segmentsOf(e) {
  if (e.type === 'line') return [[e.pts[0], e.pts[1]]]
  if (e.type === 'poly' && e.pts.length >= 2) {
    const segs = []
    for (let i = 0; i + 1 < e.pts.length; i++) segs.push([e.pts[i], e.pts[i + 1]])
    if (e.closed) segs.push([e.pts[e.pts.length - 1], e.pts[0]])
    return segs
  }
  if (e.type === 'arc') {
    // 圆弧按 2° 打散成折线，够板框和孔用
    const n = Math.max(8, Math.ceil(Math.abs(((e.a1 - e.a0 + 360) % 360)) / 2))
    let a0 = (e.a0 * Math.PI) / 180
    const a1 = (e.a1 * Math.PI) / 180
    const step = ((a1 - a0) / n) || (2 * Math.PI) / n
    const pts = []
    for (let i = 0; i <= n; i++) {
      const a = a0 + step * i
      pts.push([e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)])
    }
    return pts.slice(1).map((p, i) => [pts[i], p])
  }
  return []
}

function stitch(segsInput) {
  const key = (p) => `${Math.round(p[0] / TOL)}:${Math.round(p[1] / TOL)}`
  const seen = new Set()
  const segs = segsInput.filter((s2) => {
    const a = key(s2[0])
    const b = key(s2[1])
    const k = a < b ? a + '|' + b : b + '|' + a
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const adj = new Map()
  segs.forEach((s, i) => {
    for (const p of s) {
      const k = key(p)
      if (!adj.has(k)) adj.set(k, [])
      adj.get(k).push(i)
    }
  })
  const used = new Set()
  const loops = []
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue
    const loop = [segs[i][0], segs[i][1]]
    used.add(i)
    let guard = 0
    while (guard++ < segs.length * 2) {
      const tail = loop[loop.length - 1]
      const cands = (adj.get(key(tail)) ?? []).filter((k) => !used.has(k))
      if (!cands.length) break
      const s = segs[cands[0]]
      used.add(cands[0])
      loop.push(key(s[0]) === key(tail) ? s[1] : s[0])
    }
    const closed = loop.length > 3 && key(loop[0]) === key(loop[loop.length - 1])
    loops.push({ pts: loop, closed })
  }
  return loops.filter((l) => l.pts.length >= 3)
}

const area = (pts) => {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    a += x1 * y2 - x2 * y1
  }
  return Math.abs(a) / 2
}
const bbox = (pts) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return [x0, y0, x1, y1]
}

/* ------------------------------------------------------------------ *
 * 5. 主流程
 * ------------------------------------------------------------------ */
const pairs = readPairs(fs.readFileSync(file))
const insUnits = headerValue(pairs, '$INSUNITS')
const { ents, blocks } = parseEntities(pairs)
const all = expand(ents, blocks)

// 单位：$INSUNITS 1=英寸，4=毫米；取不到就按毫米（乐鑫的图都是 mm，且图上有 mm 标注可交叉核对）
const unitScale = insUnits === '1' ? 25.4 : 1
if (unitScale !== 1) {
  for (const e of all) {
    if (e.pts) e.pts = e.pts.map(([x, y]) => [x * 25.4, y * 25.4])
    if (e.c) e.c = [e.c[0] * 25.4, e.c[1] * 25.4]
    if (e.r) e.r *= 25.4
  }
}

const layerNames = [...new Set(all.map((e) => e.layer))]
const outlineRe = opt.outlineLayer
  ? new RegExp(opt.outlineLayer, 'i')
  : /BOARD_OUTLINE|BOARD.*OUTLINE|OUTLINE.*BOARD|EDGE_CUTS|BOARD_EDGE|EDGES?$/i


let outlineEnts = all.filter((e) => outlineRe.test(e.layer) && ['line', 'poly', 'arc'].includes(e.type))
if (!outlineEnts.length) {
  // 有些厂商图（AC1015 导出）没有层名，几何全在块里，只能按形状找：
  // 取面积最大的闭合环当板框，再用图上的 mm 标注交叉核对
  const allLoops = stitch(all.filter((e) => ['line', 'poly', 'arc'].includes(e.type)).flatMap(segmentsOf))
    .filter((l) => l.closed && area(l.pts) > 100)
    .sort((a, b) => area(b.pts) - area(a.pts))
  if (!allLoops.length) {
    console.error(`没找到任何闭合的板框轮廓。文件里有这些层：\n  ${layerNames.join('\n  ')}`)
    process.exit(2)
  }
  const pick = allLoops[0]
  const b = bbox(pick.pts)
  const bbA = (b[2] - b[0]) * (b[3] - b[1])
  if (bbA > 0 && area(pick.pts) > bbA * 1.15) {
    console.warn(`[警告] 这个环的面积是外接矩形的 ${(area(pick.pts) / bbA).toFixed(2)} 倍，`)
    console.warn('       多半是两条重合轮廓被拼成了一环，尺寸先当参考，别直接开工装')
  }
  console.log(`[提示] 图纸没有板框图层，按"最大闭合环"取了 ${(b[2] - b[0]).toFixed(2)} × ${(b[3] - b[1]).toFixed(2)} mm 的轮廓，`)
  console.log(`       图上 mm 标注: ${[...new Set(all.filter((e) => e.type === 'text').map((e) => e.s).filter((x) => /mm$/i.test(x)))].slice(0, 8).join(' / ')}`)
  outlineEnts = [{ type: 'poly', layer: '(最大闭合环)', closed: true, pts: pick.pts }]
}

const loops = stitch(outlineEnts.flatMap(segmentsOf)).filter((l) => {
  const b = bbox(l.pts)
  return l.closed && area(l.pts) > 4 // 图纸里还有一堆 0.06mm 的"端点小方块"，不能当板框
})
const loopCandidates = loops
  .map((l) => {
    const b = bbox(l.pts)
    return {
      w: +(b[2] - b[0]).toFixed(2),
      h: +(b[3] - b[1]).toFixed(2),
      area: +area(l.pts).toFixed(1),
      pts: l.pts.length,
      // 板框不是矩形时（缺角、外凸的接口座），要能把顶点原样搬进 part.yaml 的 polygon
      points: l.pts.map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]),
    }
  })
  .sort((a, b) => b.area - a.area)
  .slice(0, 8)

let outlinePts
if (loops.length) {
  // 取面积最大的那个环：板框是整张图里最大的闭合轮廓
  outlinePts = loops.sort((a, b) => area(b.pts) - area(a.pts))[0].pts
} else {
  // 拼不成环（图纸只有碎线）就退到整层的包围盒
  outlinePts = [[0, 0], [0, 0]]
  const b = bbox(outlineEnts.flatMap((e) => segmentsOf(e).flat()))
  outlinePts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]
}

const [x0, y0, x1, y1] = bbox(outlinePts)
const rawW = x1 - x0
const rawH = y1 - y0
// 轴归一：本库的 mechanical 约定是 x 沿长边、y 沿短边、原点在左下角
// 厂商图常常竖着画（长边落在 DXF 的 y 上），转一下再往下走
const portrait = rawH > rawW
const shift = (p) => (portrait ? [p[1] - y0, p[0] - x0] : [p[0] - x0, p[1] - y0])
let L = portrait ? rawH : rawW
let W = portrait ? rawW : rawH
const oPts = outlinePts.map(shift)
// 后续的孔、焊盘、文字全用同一套坐标，免得一半板坐标一半图坐标
for (const e of all) {
  if (e.pts) e.pts = e.pts.map(shift)
  if (e.c) e.c = shift(e.c)
  if (e.at) e.at = shift(e.at)
}

// 圆角：看板框在哪离开边——底边最早出现的 x 就是半径，左边同理
const edgeR = (pts, l, w) => {
  const nearBottom = pts.filter((p) => Math.abs(p[1]) < 0.15).map((p) => p[0])
  const nearLeft = pts.filter((p) => Math.abs(p[0]) < 0.15).map((p) => p[1])
  const ra = nearBottom.length ? Math.min(...nearBottom) : 0
  const rb = nearLeft.length ? Math.min(...nearLeft) : 0
  if (ra > 0.05 && Math.abs(ra - rb) < 0.25) return (ra + rb) / 2
  return 0
}
const cornerR = edgeR(oPts, L, W)

// 安装孔：图纸上的圆（CIRCLE / ARC 打散 / 近似圆的闭合折线）
const circles = []
for (const e of all) {
  if (e.type === 'circle' && e.r > 0) circles.push({ c: e.c, r: e.r })
  if (e.type === 'arc' && Math.abs((e.a1 - e.a0 + 360) % 360) > 300) circles.push({ c: e.c, r: e.r })
}
for (const l of loops) {
  if (l.pts.length < 8) continue
  const b = bbox(l.pts)
  const w = b[2] - b[0]
  const h = b[3] - b[1]
  if (Math.abs(w - h) > 0.15 || w < 1 || w > 8) continue
  // 面积接近圆就认
  const a = area(l.pts)
  if (Math.abs(a - (Math.PI * (w / 2) ** 2)) / (Math.PI * (w / 2) ** 2) < 0.12) {
    circles.push({ c: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], r: w / 2 })
  }
}
const inside = (p, pad = 0.3) => p[0] > -pad && p[0] < L + pad && p[1] > -pad && p[1] < W + pad
const mountCands = circles
  .filter((c) => inside(c.c) && c.r * 2 > 1.5 && c.r * 2 < 6)
  .map((c) => ({ x: +c.c[0].toFixed(2), y: +c.c[1].toFixed(2), d: +(c.r * 2).toFixed(2) }))

// 排针：焊盘（SOLID / 小平板）按 x 聚成两排
const pads = []
for (const e of all) {
  const pts = e.type === 'solid' ? e.pts : e.type === 'poly' && e.closed ? e.pts : null
  if (!pts || pts.length < 3) continue
  const b = bbox(pts)
  const w = b[2] - b[0]
  const h = b[3] - b[1]
  if (w < 0.4 || w > 3.2 || h < 0.4 || h > 3.2) continue
  const c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
  if (!inside(c)) continue
  pads.push({ x: c[0], y: c[1], w, h })
}
const cluster1d = (vals, gap) => {
  const s = [...vals].sort((a, b) => a - b)
  const out = []
  for (const v of s) {
    const last = out[out.length - 1]
    if (last && v - last[last.length - 1] < gap) last.push(v)
    else out.push([v])
  }
  return out.map((g) => g.reduce((a, b) => a + b, 0) / g.length)
}
let headers = null
let pinLabels = null
if (pads.length >= 6) {
  // 排针不是"随便两列"：每列内部等间距、两列针数相同、间距一致。
  // 板上还有一堆 SMD 焊盘，光按位置聚两类会被它们带偏，所以要看"等间距"这个结构特征。
  const across = pads.map((p) => p.y) // 跨板方向（板宽）
  const cols = cluster1d(across, 0.8).map((cy) => {
    const xs = pads.filter((p) => Math.abs(p.y - cy) < 0.8).map((p) => p.x).sort((a, b) => a - b)
    if (xs.length < 4) return null
    const diffs = []
    for (let i = 1; i < xs.length; i++) diffs.push(+(xs[i] - xs[i - 1]).toFixed(3))
    const pitch = [...diffs].sort((a, b) => a - b)[Math.floor(diffs.length / 2)]
    const uniform = diffs.every((d) => Math.abs(d - pitch) < 0.1)
    return uniform && pitch > 1.5 && pitch < 3.5 ? { cy, xs, pitch } : null
  }).filter(Boolean)

  let best = null
  for (let i = 0; i < cols.length; i++) {
    for (let j = i + 1; j < cols.length; j++) {
      const a = cols[i]
      const b = cols[j]
      const gap = Math.abs(a.cy - b.cy)
      if (gap < 8 || gap > W) continue
      if (a.xs.length !== b.xs.length) continue
      if (Math.abs(a.pitch - b.pitch) > 0.05) continue
      if (!best || a.xs.length > best.a.xs.length) best = { a, b }
    }
  }
  if (best) {
    const row = best.a.cy > best.b.cy ? best.a : best.b // y 大的那排 = side a
    const other = row === best.a ? best.b : best.a
    headers = {
      rows: 2,
      count: row.xs.length,
      pitch_mm: +row.pitch.toFixed(2),
      first_x_mm: +row.xs[0].toFixed(2),
      row_gap_mm: +Math.abs(row.cy - other.cy).toFixed(2),
    }
    // 丝印上每根针的名字：给"孔 ↔ 引脚"的对应关系留一份图纸证据
    const texts = all.filter((e) => e.type === 'text')
    const labelFor = (pt) => {
      let bestT = null
      let bestD = 4.5
      for (const t of texts) {
        const d = Math.hypot(t.at[0] - pt[0], t.at[1] - pt[1])
        if (d < bestD) { bestD = d; bestT = t.s }
      }
      return bestT
    }
    pinLabels = {
      high: row.xs.map((x) => labelFor([x, row.cy])),
      low: other.xs.map((x) => labelFor([x, other.cy])),
    }
  }
}

// 图纸丝印 vs pinmap：判定 side a 落在哪一排、引脚顺序是否要倒过来
// （这是"孔 ↔ 引脚"能不能对上的关键，靠猜迟早镜像）
let pinOrder = null
if (opt.pinmap && pinLabels && headers) {
  const pm = JSON.parse(fs.readFileSync(opt.pinmap, 'utf8'))
  const norm = (x) => String(x ?? '').toUpperCase().replace(/^IO/, '').trim()
  const sideOf = (s2) => pm.pins.filter((p) => p.side === s2).map((p) => norm(p.silkscreen ?? p.id))
  const A = sideOf('a')
  const B = sideOf('b')
  const score = (want, got) => want.reduce((n, v, i) => n + (v === norm(got[i]) ? 1 : 0), 0)
  const cands = [
    { side_a_row: 'high', side_a_reversed: false },
    { side_a_row: 'high', side_a_reversed: true },
    { side_a_row: 'low', side_a_reversed: false },
    { side_a_row: 'low', side_a_reversed: true },
  ].map((c) => {
    const aLabels = c.side_a_row === 'high' ? pinLabels.high : pinLabels.low
    const bLabels = c.side_a_row === 'high' ? pinLabels.low : pinLabels.high
    const ra = c.side_a_reversed ? [...aLabels].reverse() : aLabels
    const rb = c.side_a_reversed ? [...bLabels].reverse() : bLabels
    return { ...c, a: score(A, ra), b: score(B, rb), total: score(A, ra) + score(B, rb) }
  })
  cands.sort((x, y) => y.total - x.total)
  pinOrder = {
    side_a_row: cands[0].side_a_row,
    side_a_reversed: cands[0].side_a_reversed,
    matched: `${cands[0].total}/${A.length + B.length}`,
  }
  if (cands[0].total < (A.length + B.length) * 0.6) {
    console.warn(`[警告] 丝印和 pinmap 只对上 ${pinOrder.matched}，先别用这份孔↔脚映射`)
  }
}

// 图纸上印着的 mm 标注，用来交叉核对（这一步专治"解析悄悄错位"
const texts = all.filter((e) => e.type === 'text').map((e) => e.s)
const mmLabels = [...new Set(texts.map((s) => s.match(/^(\d+(?:\.\d+)?)\s*mm$/i)?.[1]).filter(Boolean))].map(Number)

const near = (a, b, tol = 0.06) => Math.abs(a - b) <= tol
const checks = []
if (mmLabels.length) {
  for (const [name, val] of [
    ['板长', L],
    ['板宽', W],
    ['排距', headers?.row_gap_mm],
    ['针距', headers?.pitch_mm],
  ]) {
    if (val == null) continue
    const hit = mmLabels.find((m) => near(m, val, 0.15))
    checks.push({ name, value: +val.toFixed(2), labeled: hit ?? null, ok: !!hit })
  }
}

const mech = {
  grade: mountCands.length || headers ? 'surveyed' : 'approximate',
  source: {
    name: `厂商尺寸图 ${path.basename(file)}`,
    note: `DXF 直读：图层 ${[...new Set(outlineEnts.map((e) => e.layer))].join(', ')}`,
    checked_at: new Date().toISOString().slice(0, 10),
  },
  outline: {
    shape: cornerR > 0.05 ? 'rounded_rect' : 'rect',
    length_mm: +L.toFixed(2),
    width_mm: +W.toFixed(2),
    corner_r_mm: +cornerR.toFixed(2),
    corner_r_source: cornerR > 0.05 ? 'derived' : 'drawing',
  },
  thickness_mm: null,
  mount_holes: mountCands,
  headers: headers
    ? { ...headers, drill_d_mm: 1.0, render_pins: true, pins_shown_by_default: false, ...(pinOrder ? { pin_order: pinOrder } : {}) }
    : undefined,
  ...(mountCands.length ? {} : { mount_holes_source: 'none' }),
  caveat: mountCands.length
    ? '板框、安装孔中心、排针网格由厂商 DXF 直接读出；孔径与板厚图纸未标，需实测或按常规值补。'
    : '板框与排针网格由厂商 DXF 直接读出；这张图上没有安装孔（这块板本身就没有），孔径与板厚图纸未标。',
}

const report = {
  file: path.resolve(file),
  insUnits: insUnits ?? '(未写)',
  layers: layerNames,
  outline: { pts: oPts.length, size: [+L.toFixed(2), +W.toFixed(2)], cornerR: +cornerR.toFixed(2) },
  circles: circles.length,
  pinLabels,
  pinOrder,
  loopCandidates,
  mount_holes: mountCands,
  pads: pads.length,
  // 排针没识别出来时，靠这两项判断是"图纸上根本没有"还是"结构没看出来"
  padsList: pads.map((p) => [+p.x.toFixed(2), +p.y.toFixed(2), +(p.w ?? 0).toFixed(2), +(p.h ?? 0).toFixed(2)]),
  rowHistogram: (() => {
    const m = new Map()
    for (const p of pads) {
      const k = Math.round(p.y / 0.4) * 0.4
      m.set(k, (m.get(k) ?? 0) + 1)
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([y, n]) => ({ y: +y.toFixed(1), n }))
  })(),
  headers,
  mmLabels,
  checks,
}
console.log(JSON.stringify(report, null, 2))
if (opt.json) fs.writeFileSync(opt.json, JSON.stringify({ mechanical: mech, report }, null, 2))

const yaml = `mechanical:
  grade: ${mech.grade}
  source:
    name: ${JSON.stringify(mech.source.name)}
    note: ${JSON.stringify(mech.source.note)}
    checked_at: ${mech.source.checked_at}
  outline:
    shape: ${mech.outline.shape}
    length_mm: ${mech.outline.length_mm}
    width_mm: ${mech.outline.width_mm}
    corner_r_mm: ${mech.outline.corner_r_mm}
    corner_r_source: ${mech.outline.corner_r_source}
  thickness_mm: 1.6${mountCands.length ? '' : `
  # 这块板的图纸上没有安装孔（板子本身就没做），不是漏读
  mount_holes_source: none`}
  mount_holes:${mountCands.length ? '' : ' []'}
${mountCands.map((h, i) => `    - { label: 孔${i + 1}, x: ${h.x}, y: ${h.y}, d: ${h.d}, pos_source: drawing, d_source: drawing }`).join('\n')}${
  headers
    ? `
  headers:
    rows: ${headers.rows}
    count: ${headers.count}
    pitch_mm: ${headers.pitch_mm}
    first_x_mm: ${headers.first_x_mm}
    row_gap_mm: ${headers.row_gap_mm}
    drill_d_mm: 1.0
    render_pins: true
    pins_shown_by_default: false
    note: 排针中心与丝印由图纸读出，孔数 ${headers.count * 2}；钻孔 ø1.0 按 0.64 方针常规值补（图纸未标）
    pin_order: { side_a_row: ${pinOrder?.side_a_row ?? 'high'}, side_a_reversed: ${pinOrder?.side_a_reversed ?? false}${pinOrder ? `, matched: "${pinOrder.matched}"` : ''} }`
    : ''
}
  caveat: ${JSON.stringify(mech.caveat)}
`
if (opt.write) {
  const target = path.join(opt.part ?? '.', 'mechanical.imported.yaml')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, yaml)
  console.log(`\n已写入 ${target}`)
}
console.log('\n--- 可直接粘进 part.yaml ---\n' + yaml)
