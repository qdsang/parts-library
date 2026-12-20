#!/usr/bin/env node
/**
 * 厂商 STEP → 站内 3D（GLB）+ 机械真值（外形轮廓）
 *
 * 用法：
 *   node scripts/import-step.mjs <file.step> [--part parts/mcu/xxx] [--write] [--json out.json] [--rot-y 90]
 *
 * 为什么要有这条管线：
 *   声明式几何（box / cyl 拼装）能让人认出是这块板，但孔位、USB 开口、元件高度
 *   都是估的。厂商 STEP 是 CAD 本体，三角化之后每个孔的边都是真的。
 *
 * 做的事只有三件，不猜：
 *   1. 三角化 STEP（occt-import-js，OpenCascade 的 WASM 版，纯 node，不需要 Python）
 *   2. 挑出 PCB 那一片（最薄、水平面积最大的那个网格），以它的包围盒中心做原点
 *   3. 把 PCB 顶面的边界串成多边形，直接当 mechanical.outline.points 用
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import occtimportjs from 'occt-import-js'
import { buildGlb } from './lib/glb.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
const flag = (name) => args.includes('--' + name)
const value = (name) => {
  const i = args.indexOf('--' + name)
  return i >= 0 ? args[i + 1] : null
}
if (!file) {
  console.error('用法: node scripts/import-step.mjs <file.step> [--part parts/...] [--write] [--json out.json]')
  process.exit(1)
}

const WASM_DIR = path.join(ROOT, 'node_modules/occt-import-js/dist')
const occt = await occtimportjs({ locateFile: (n) => path.join(WASM_DIR, n) })
const res = occt.ReadStepFile(new Uint8Array(fs.readFileSync(file)), {
  linearUnit: 'millimeter',
  linearDeflectionType: 'absolute_value',
  linearDeflection: 0.06,
  angularDeflection: 0.3,
})
if (!res.success || !res.meshes?.length) {
  console.error('STEP 解析失败：' + JSON.stringify(res).slice(0, 300))
  process.exit(1)
}

/* ---------------- 1. 统算每个网格的包围盒 -------------------------------- */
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
  const size = max.map((v, c) => v - min[c])
  return { i, mesh: m, name: m.name || `mesh-${i}`, min, max, size }
})

/* ---------------- 2. 找 PCB：薄 + 水平面积最大 ---------------------------- */
// Y 朝上（STEP 里板子躺在 XZ 平面），所以判据是 y 厚度小、xz 面积大
const pcbPick = value('pcb')
const cand = [...boxes].sort((a, b) => b.size[0] * b.size[2] - a.size[0] * a.size[2])
const pcb =
  (pcbPick && boxes.find((b) => b.name === pcbPick)) ||
  cand.find((b) => b.size[1] < 3 && b.size[0] * b.size[2] > 50) ||
  cand[0]
const L = pcb.size[0]
const W = pcb.size[2]
const T = pcb.size[1]
const cx = (pcb.min[0] + pcb.max[0]) / 2
const cz = (pcb.min[2] + pcb.max[2]) / 2
const yBase = pcb.min[1]

// 厂商画图时长边可能沿 Z（Pico 就是），而站里约定 X = 长。
// --rot-y 90 把长边转回 X 轴：（x,z）→（z,-x），是纯旋转不镜像。
const rotDeg = Number(value('rot-y') ?? 0)
const rotRad = (rotDeg * Math.PI) / 180
const cosR = Math.cos(rotRad)
const sinR = Math.sin(rotRad)
const rotXZ = (x, z) => [x * cosR + z * sinR, -x * sinR + z * cosR]
const swapAxes = Math.abs(Math.round(rotDeg / 90) % 2) === 1

/* ---------------- 3. PCB 顶面边界 → 外形多边形 --------------------------- */
function outlineOf(box) {
  const m = box.mesh
  const pos = m.attributes.position.array
  const idx = m.index.array
  const yTop = box.max[1]
  const key = (k) => `${pos[k * 3].toFixed(2)},${pos[k * 3 + 2].toFixed(2)}`
  const edges = new Map()
  const seen = new Set()
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]
    const b = idx[t + 1]
    const c = idx[t + 2]
    // 顶面三角形：三个顶点都在顶面上方 0.15mm 内
    const yMax = Math.max(pos[a * 3 + 1], pos[b * 3 + 1], pos[c * 3 + 1])
    if (yMax < yTop - 0.15) continue
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const kp = key(p)
      const kq = key(q)
      if (kp === kq) continue
      const ek = kp < kq ? kp + '|' + kq : kq + '|' + kp
      const hit = edges.get(ek)
      if (hit) hit.n++
      else edges.set(ek, { n: 1, p: kp, q: kq })
    }
  }
  const boundary = [...edges.values()].filter((e) => e.n === 1)
  const adj = new Map()
  for (const e of boundary) {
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
    while (guard++ < 20000) {
      const nexts = (adj.get(cur) || []).filter((n) => !used.has(n))
      if (!nexts.length) break
      // 优先沿"离上一个点最远"的方向走，避免在锯齿处折返
      const nxt = nexts[0]
      used.add(nxt)
      if (nxt === start) break
      loop.push(nxt)
      cur = nxt
    }
    if (loop.length >= 4) loops.push(loop)
  }
  const area = (pts) => {
    let s = 0
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[(i + 1) % pts.length]
      s += x1 * y2 - x2 * y1
    }
    return Math.abs(s) / 2
  }
  const polys = loops
    .map((lp) => lp.map((k) => k.split(',').map(Number)))
    .sort((a, b) => area(b) - area(a))
  seen.add(0)
  return polys[0] || null
}

const poly = outlineOf(pcb)

/* ---------------- 4. 简化多边形（共线点 + RDP） -------------------------- */
function rdp(pts, eps) {
  if (pts.length < 3) return pts
  const dist = (p, a, b) => {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len = Math.hypot(dx, dy)
    if (!len) return Math.hypot(p[0] - a[0], p[1] - a[1])
    return Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / len
  }
  let maxD = -1
  let at = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = dist(pts[i], pts[0], pts[pts.length - 1])
    if (d > maxD) {
      maxD = d
      at = i
    }
  }
  if (maxD <= eps) return [pts[0], pts[pts.length - 1]]
  return [...rdp(pts.slice(0, at + 1), eps).slice(0, -1), ...rdp(pts.slice(at), eps)]
}

// 闭合多边形：从"离起点最远的点"处切开再各做一次 RDP，避免首尾被当成一条直线
function simplifyClosed(pts, eps = 0.04) {
  if (!pts || pts.length < 5) return pts
  let far = 0
  let farD = -1
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1])
    if (d > farD) {
      farD = d
      far = i
    }
  }
  const a = rdp(pts.slice(0, far + 1), eps)
  const b = rdp([...pts.slice(far), pts[0]], eps)
  return [...a.slice(0, -1), ...b.slice(0, -1)]
}

// 归一化到"板左下角、X 向右、Y 向上"的机械坐标系
const rawPts = poly ? simplifyClosed(poly) : null
const normPts = rawPts
  ? rawPts
      .map(([x, z]) => [+(x - pcb.min[0]).toFixed(2), +(pcb.max[2] - z).toFixed(2)])
      .filter((p, i, arr) => i === 0 || Math.hypot(p[0] - arr[i - 1][0], p[1] - arr[i - 1][1]) > 0.02)
  : null
// 去掉与首点重合的尾点（earcut 会算错）
if (normPts && normPts.length > 1) {
  const [fx, fy] = normPts[0]
  const [lx, ly] = normPts[normPts.length - 1]
  if (Math.hypot(fx - lx, fy - ly) < 0.02) normPts.pop()
}
// 串环偶尔会在锯齿处断掉，串出来的面积明显小于板框就不要了：
// 与其给一条错的多边形，不如老老实实退回"圆角矩形 + 尺寸"。
const polyArea = (pts) => {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    s += x1 * y2 - x2 * y1
  }
  return Math.abs(s) / 2
}
const goodPoly = normPts && normPts.length >= 8 && polyArea(normPts) > L * W * 0.85

/* ---------------- 5. 颜色 & 材质 ---------------------------------------- */
// STEP 给的是线性 RGB，GLB 的 baseColorFactor 也是线性 —— 直接照搬，别做 gamma，
// 做了会整体发白（第一版就吃过这个亏）。灰且亮的当金属，其余当塑料/阻焊。
// STEP 不带配色时（Pico 官方 STEP 就是无色的），全件会退成同一个中灰，
// 芯片、按键、USB 混成一片。厂商给节点起的名字就是器件名，按名字给一档接近实物的底色；
// 名字也是 mesh-N 的，长的当 USB 金属壳，小的当焊盘/引脚。
const STEP_TONE = [
  [/SWITCH|BUTTON/i, [0.035, 0.036, 0.04], 0, 0.55],
  [/USB/i, [0.55, 0.56, 0.58], 0.45, 0.3],
  [/MURATA/i, [0.45, 0.46, 0.48], 0.4, 0.35],
  [/MICROCONTROLLER|ONSEMI|RICHTEK|DIODES|AEL|WINBOND|BOURNS/i, [0.055, 0.057, 0.065], 0, 0.5],
  [/LED/i, [0.62, 0.62, 0.6], 0, 0.5],
]
function fallbackTone(name = '', size) {
  for (const [re, color, metallic, roughness] of STEP_TONE) {
    if (re.test(name)) return { color, metallic, roughness }
  }
  const longest = size ? Math.max(...size) : 0
  if (longest > 4) return { color: [0.55, 0.56, 0.58], metallic: 0.45, roughness: 0.3 }
  return { color: [0.72, 0.6, 0.34], metallic: 0.3, roughness: 0.4 }
}

function materialOf(m, size) {
  const c = m.color
  if (!c) return fallbackTone(m.name, size)
  const [r, g, b] = c
  const grey = Math.abs(r - g) < 0.05 && Math.abs(g - b) < 0.05
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  if (grey && lum > 0.5) return { color: [0.62, 0.63, 0.64], metallic: 0.85, roughness: 0.3 }
  if (grey && lum < 0.06) return { color: [0.045, 0.045, 0.05], metallic: 0, roughness: 0.55 }
  return { color: [r, g, b].map((v) => +v.toFixed(4)), metallic: 0, roughness: 0.75 }
}

const meshes = boxes.map((b, k) => {
  // 厂商 STEP 的配色是"示意图配色"，不一定等于实物：XIAO 的阻焊是黑的，
  // STEP 却给了棕黄。所以允许 --pcb-color 覆盖板子本体，其余照搬。
  const isPcb = b.i === pcb.i
  const mat = isPcb && value('pcb-color')
    ? {
        color: value('pcb-color').split(',').map(Number),
        metallic: 0,
        roughness: 0.55,
      }
    : materialOf(b.mesh, b.size)
  const pos = []
  const src = b.mesh.attributes.position.array
  const srcNor = b.mesh.attributes.normal.array
  const nor = []
  for (let i = 0; i < src.length; i += 3) {
    // 平移到 PCB 中心；Y 落地到 0（板底贴着 y=0）
    const [rx, rz] = rotXZ(src[i] - cx, src[i + 2] - cz)
    pos.push(rx, src[i + 1] - yBase, rz)
    const [nx, nz] = rotXZ(srcNor[i], srcNor[i + 2])
    nor.push(nx, srcNor[i + 1], nz)
  }
  const idx = Array.from(b.mesh.index.array)
  return { name: b.name, pos, nor, idx, color: mat.color, metallic: mat.metallic, roughness: mat.roughness }
})

/* ---------------- 6. 落盘 ------------------------------------------------- */
const report = {
  file: path.basename(file),
  meshes: boxes.length,
  tris: boxes.reduce((s, b) => s + b.mesh.index.array.length / 3, 0),
  pcb: { name: pcb.name, length_mm: +(swapAxes ? W : L).toFixed(2), width_mm: +(swapAxes ? L : W).toFixed(2), thickness_mm: +T.toFixed(2) },
  // 转过轴以后多边形是在老轴上量的，不能直接当新轮廓用，退回圆角矩形
  outline: goodPoly && !swapAxes ? { shape: 'polygon', points: normPts.length, vertices: normPts } : { shape: 'rounded_rect' },
  parts: boxes
    .map((b) => ({
      name: b.name,
      size: b.size.map((v) => +v.toFixed(2)),
      at: [b.min[0] - pcb.min[0], b.min[1] - yBase, b.min[2] - pcb.min[2]].map((v) => +v.toFixed(2)),
    }))
    .sort((a, b) => b.size[0] * b.size[2] - a.size[0] * a.size[2])
    .slice(0, 25),
}
if (value('json')) fs.writeFileSync(value('json'), JSON.stringify(report, null, 2))

console.log(`STEP  ${report.file}`)
console.log(`  ${report.meshes} 个网格 / ${report.tris} 个三角面`)
console.log(`  PCB「${pcb.name}」 ${L.toFixed(2)} × ${W.toFixed(2)} × ${T.toFixed(2)} mm`)
if (goodPoly) console.log(`  外形多边形 ${normPts.length} 顶点`)
else console.log('  外形多边形没串成（面积对不上），退回圆角矩形')

const partArg = value('part')
if (flag('write')) {
  if (!partArg) {
    console.error('--write 需要 --part parts/<分类>/<零件>')
    process.exit(1)
  }
  const dir = path.resolve(ROOT, partArg)
  const out = path.join(dir, 'model')
  fs.mkdirSync(out, { recursive: true })
  const glb = buildGlb(meshes)
  fs.writeFileSync(path.join(out, 'part.glb'), glb)
  fs.copyFileSync(file, path.join(out, 'vendor.step'))
  console.log(`  写入 ${path.relative(ROOT, path.join(out, 'part.glb'))}  ${glb.length} bytes`)
  console.log(`  写入 ${path.relative(ROOT, path.join(out, 'vendor.step'))}  ${fs.statSync(file).size} bytes`)
}
