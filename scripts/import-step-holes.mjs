#!/usr/bin/env node
/**
 * 厂商 STEP → 板上的圆孔坐标（给工装用）
 *
 * 为什么单独一个脚本：
 *   import-step.mjs 只串"外形那一圈"，孔在它眼里是顶面的内环，直接被丢掉了。
 *   但工装真正要对的是孔，所以这里把顶面的**所有**闭合环都拿出来，挑圆的。
 *
 * 做法（不猜，只量）：
 *   1. 三角化 STEP，挑 PCB（最薄 + 水平面积最大）
 *   2. 取 PCB 顶面的三角形，按"半边只出现一次"抽出所有边界环
 *   3. 对每个环拟合圆：质心 + 平均半径 + 半径标准差；std/mean 小且半径合理 → 认成圆孔
 *   4. 换算到 mechanical 的坐标系（板左下角为原点、X 向右、Y 向上，单位 mm）
 *
 * 用法：
 *   node scripts/import-step-holes.mjs <file.step> [--json out.json] [--min-r 0.3] [--max-r 2]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import occtimportjs from 'occt-import-js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
const value = (n) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : null
}
if (!file) {
  console.error('用法: node scripts/import-step-holes.mjs <file.step> [--json out.json]')
  process.exit(1)
}

const WASM_DIR = path.join(ROOT, 'node_modules/occt-import-js/dist')
const occt = await occtimportjs({ locateFile: (n) => path.join(WASM_DIR, n) })
const res = occt.ReadStepFile(new Uint8Array(fs.readFileSync(file)), {
  linearUnit: 'millimeter',
  linearDeflectionType: 'absolute_value',
  linearDeflection: 0.05,
  angularDeflection: 0.25,
})
if (!res.success || !res.meshes?.length) {
  console.error('STEP 解析失败')
  process.exit(1)
}

const boxes = res.meshes.map((m, i) => {
  const p = m.attributes.position.array
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let k = 0; k < p.length; k += 3) {
    for (let c = 0; c < 3; c++) {
      if (p[k + c] < min[c]) min[c] = p[k + c]
      if (p[k + c] > max[c]) max[c] = p[k + c]
    }
  }
  return { i, mesh: m, name: m.name || `mesh-${i}`, min, max, size: max.map((v, c) => v - min[c]) }
})

const cand = [...boxes].sort((a, b) => b.size[0] * b.size[2] - a.size[0] * a.size[2])
const pcb = cand.find((b) => b.size[1] < 3 && b.size[0] * b.size[2] > 50) || cand[0]
console.log(`PCB 网格: ${pcb.name}  ${pcb.size.map((v) => v.toFixed(2)).join(' × ')}`)
if (args.includes('--debug')) {
  const pos = pcb.mesh.attributes.position.array
  const idx = pcb.mesh.index.array
  let nearTop = 0
  for (let t = 0; t < idx.length; t += 3) {
    const ym = Math.max(pos[idx[t] * 3 + 1], pos[idx[t + 1] * 3 + 1], pos[idx[t + 2] * 3 + 1])
    if (ym > pcb.max[1] - 0.12) nearTop++
  }
  console.log('三角面', idx.length / 3, '顶面附近', nearTop, 'y范围', pcb.min[1].toFixed(2), pcb.max[1].toFixed(2))
}

/** 顶面所有闭合环（含内孔），返回 [{ pts:[[x,z]...], area }] */
function topLoops(box) {
  const pos = box.mesh.attributes.position.array
  const idx = box.mesh.index.array
  const yTop = box.max[1]
  // 量化到 0.01mm 再当顶点 id：STEP 三角化后同一位置的顶点常带 float32 尾差，
  // 用原始坐标串做 key 会让边界边被拆散，环永远闭不上（这是首跑 0 孔的元凶）
  const key = (k) => `${Math.round(pos[k * 3] * 100)},${Math.round(pos[k * 3 + 2] * 100)}`
  const edges = new Map()
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t], idx[t + 1], idx[t + 2]]
    // 只取"三个顶点都贴在顶面"的三角面。用 max 判会让孔壁三角也混进来，
    // 孔壁与顶面各用一次同一条边 → 边界边直接归零，一个环也串不出来。
    const yMin = Math.min(pos[tri[0] * 3 + 1], pos[tri[1] * 3 + 1], pos[tri[2] * 3 + 1])
    if (yMin < yTop - 0.05) continue
    for (let e = 0; e < 3; e++) {
      const a = tri[e]
      const b = tri[(e + 1) % 3]
      const kp = key(a)
      const kq = key(b)
      if (kp === kq) continue
      const ek = kp < kq ? kp + '|' + kq : kq + '|' + kp
      const hit = edges.get(ek)
      if (hit) hit.n++
      else edges.set(ek, { n: 1, p: kp, q: kq })
    }
  }
  const adj = new Map()
  for (const e of edges.values()) {
    if (e.n !== 1) continue
    if (!adj.has(e.p)) adj.set(e.p, [])
    if (!adj.has(e.q)) adj.set(e.q, [])
    adj.get(e.p).push(e.q)
    adj.get(e.q).push(e.p)
  }
  const used = new Set()
  const loops = []
  for (const start of adj.keys()) {
    if (used.has(start)) continue
    const loop = [start]
    used.add(start)
    let cur = start
    let guard = 0
    let closed = false
    while (guard++ < 20000) {
      // 回到起点算闭合：used 里已含 start，所以这里必须显式放行
      const nexts = (adj.get(cur) || []).filter((n) => !used.has(n))
      if (!nexts.length) {
        if ((adj.get(cur) || []).includes(start)) closed = true
        break
      }
      const nxt = nexts[0]
      used.add(nxt)
      loop.push(nxt)
      cur = nxt
    }
    if (closed && loop.length >= 6) {
      const pts = loop.map((k) => k.split(',').map((v) => Number(v) / 100))
      let s = 0
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i]
        const [x2, y2] = pts[(i + 1) % pts.length]
        s += x1 * y2 - x2 * y1
      }
      loops.push({ pts, area: Math.abs(s) / 2 })
    }
  }
  return loops
}

const minR = Number(value('min-r') ?? 0.25)
const maxR = Number(value('max-r') ?? 2.5)
const loops = topLoops(pcb).sort((a, b) => b.area - a.area)
if (args.includes('--debug')) {
  console.log('顶面环数', loops.length)
  console.log(loops.slice(0, 12).map((l) => l.pts.length + '点 ' + l.area.toFixed(2) + 'mm2').join(' / '))
}
const boardArea = pcb.size[0] * pcb.size[2]

const holes = []
for (const lp of loops) {
  if (lp.area > boardArea * 0.5) continue // 外形那一圈
  const pts = lp.pts
  const cxs = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const czs = pts.reduce((s, p) => s + p[1], 0) / pts.length
  const rs = pts.map((p) => Math.hypot(p[0] - cxs, p[1] - czs))
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / rs.length)
  if (mean < minR || mean > maxR) continue
  if (sd / mean > 0.18) continue // 不是圆（长方形开窗之类）
  holes.push({
    x: +(cxs - pcb.min[0]).toFixed(3),
    y: +(pcb.max[2] - czs).toFixed(3),
    d: +(mean * 2).toFixed(2),
    roundness: +(sd / mean).toFixed(3),
  })
}

// 按行聚类：y 相近的归一排，方便看出排距
holes.sort((a, b) => a.y - b.y || a.x - b.x)
const rows = []
for (const h of holes) {
  const row = rows.find((r) => Math.abs(r.y - h.y) < 0.35)
  if (row) {
    row.holes.push(h)
    row.y = row.holes.reduce((s, x) => s + x.y, 0) / row.holes.length
  } else rows.push({ y: h.y, holes: [h] })
}

console.log(`找到 ${holes.length} 个圆孔，${rows.length} 排`)
for (const r of rows) {
  const xs = r.holes.map((h) => h.x).sort((a, b) => a - b)
  const gaps = xs.slice(1).map((v, i) => +(v - xs[i]).toFixed(2))
  console.log(
    `  y=${r.y.toFixed(2)}  ${r.holes.length} 个  x: ${xs[0]?.toFixed(2)} → ${xs[xs.length - 1]?.toFixed(2)}  d≈${r.holes[0].d}  节距 ${[...new Set(gaps)].slice(0, 4).join('/')}`
  )
}

const out = { file: path.basename(file), pcb: pcb.name, size: pcb.size, holes, rows: rows.map((r) => ({ y: +r.y.toFixed(2), count: r.holes.length, holes: r.holes })) }
const jsonPath = value('json')
if (jsonPath) {
  fs.writeFileSync(jsonPath, JSON.stringify(out, null, 1))
  console.log('→ ' + jsonPath)
}
