#!/usr/bin/env node
/**
 * 零件库校验。CI 里跑的就是这个（npm run validate）。
 *
 * 检查项：
 *   1. 必填字段齐全、id 格式合规、status 取值合法
 *   2. 每个 spec 都带 source（本库的立库原则）
 *   3. pinmap 里的引脚 ↔ part.yaml 的 breakout 双向一致
 *   4. part.yaml 引用的模型文件真实存在
 *   5. GLB 包围盒尺寸 ↔ dimensions 一致（误差在 bbox_tolerance 内）
 *
 * 退出码非 0 表示有错误，GitHub Actions 会因此失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { baseCardSize, fitCardSize, pinLayout } from '../src/sketch/model.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const warnings = []
const err = (m) => errors.push(m)
const warn = (m) => warnings.push(m)

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const STATUS = ['draft', 'partial', 'verified', 'deprecated']
const SOURCES = ['official', 'measured', 'community', 'estimated']
const CONFIDENCE = ['high', 'medium', 'low']

/** 读 GLB 的节点名：用来断言"该有的部件在不在"（比如焊盘铜环） */
function readGlbNodeNames(file) {
  const b = fs.readFileSync(file)
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'))
  return (json.nodes ?? []).map((n) => n.name)
}

/**
 * 从 GLB 的所有 POSITION accessor 合并出包围盒，返回 [dx, dy, dz] 单位 mm。
 *
 * 多部件模型里每个 primitive 有自己的 accessor，
 * 只看 accessor[0] 量到的是其中一块（比如 PCB 基板），不是整机外形。
 */
function readGlbBbox(file) {
  const b = fs.readFileSync(file)
  if (b.length < 20) throw new Error('文件过小')
  const magic = b.readUInt32LE(0)
  if (magic !== 0x46546c67) throw new Error('不是合法 GLB（magic 不匹配）')
  const jsonLen = b.readUInt32LE(12)
  const gltf = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'))

  const posIdx = new Set()
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.attributes?.POSITION != null) posIdx.add(prim.attributes.POSITION)
    }
  }
  if (!posIdx.size) posIdx.add(0)

  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const i of posIdx) {
    const acc = gltf.accessors?.[i]
    if (!acc?.min || !acc?.max) throw new Error(`accessor[${i}] 缺少 min/max`)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], acc.min[k])
      max[k] = Math.max(max[k], acc.max[k])
    }
  }
  // glTF 轴序 X/Y/Z；本库约定建模时 1 单位 = 1mm
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
}

function checkPart(dir) {
  const pf = path.join(dir, 'part.yaml')
  if (!fs.existsSync(pf)) return err(`${dir}: 缺少 part.yaml`)

  const p = yaml.load(fs.readFileSync(pf, 'utf8'))
  const pid = p.id ?? '<无 id>'

  // 1. 必填与取值
  for (const f of ['id', 'name', 'category', 'status', 'specs', 'interfaces', 'dimensions']) {
    if (!p[f]) err(`[${pid}] 缺少必填字段 ${f}`)
  }
  if (!ID_RE.test(String(p.id ?? ''))) err(`[${pid}] id 必须是小写连字符格式`)
  if (!STATUS.includes(p.status)) err(`[${pid}] status 取值非法`)

  // 2. specs 溯源
  const noTime = []
  ;(p.specs ?? []).forEach((s, i) => {
    if (!s.source) err(`[${pid}] specs[${i}] (${s.key}) 缺少 source`)
    else if (!SOURCES.includes(s.source)) err(`[${pid}] specs[${i}] source 取值非法: ${s.source}`)
    if (['official', 'community'].includes(s.source) && !s.verified_at) noTime.push(s.key)
  })
  if (noTime.length) {
    warn(`[${pid}] ${noTime.length} 项规格有来源但未标核验时间（draft 阶段可接受）: ${noTime.join(', ')}`)
  }

  // 3. pinmap 交叉校验
  // 不写 pinmap 字段 = 这个零件没有引脚（线材、铜柱、电机端子），合法
  const pmFile = path.join(dir, p.pinmap ?? 'pinmap.json')
  if (!p.pinmap) {
    // 跳过
  } else if (!fs.existsSync(pmFile)) {
    err(`[${pid}] pinmap 文件不存在: ${pmFile}`)
  } else {
    const pm = JSON.parse(fs.readFileSync(pmFile, 'utf8'))
    const pins = pm.pins ?? []
    // 按丝印比对，不按内部 id：左右两列都有 GND，id 必须唯一但丝印可以重名
    const pinIds = new Set([...pins, ...(pm.extra_pins ?? [])].map((x) => String(x.silkscreen ?? x.id)))
    const exposed = new Set(p.breakout?.exposed ?? [])

    if (exposed.size) {
      const onlyYaml = [...exposed].filter((x) => !pinIds.has(x))
      const onlyPin = [...pinIds].filter((x) => !exposed.has(x))
      if (onlyYaml.length) err(`[${pid}] breakout.exposed 有但 pinmap 里没有: ${onlyYaml.sort()}`)
      if (onlyPin.length) err(`[${pid}] pinmap 有但 breakout.exposed 里没有: ${onlyPin.sort()}`)
    }

    const declared = p.breakout?.exposed_count
    if (declared && declared !== pins.length + (pm.extra_pins?.length ?? 0)) {
      err(`[${pid}] exposed_count=${declared} 但 pinmap 有 ${pins.length + (pm.extra_pins?.length ?? 0)} 个 pin`)
    }

    const cv = pm.canvas ?? {}
    for (const x of pins) {
      if (!CONFIDENCE.includes(x.confidence)) err(`[${pid}] pin ${x.id} confidence 非法`)
      if (cv.width_px && !(x.x >= 0 && x.x <= cv.width_px)) err(`[${pid}] pin ${x.id} x 坐标越界`)
      if (cv.height_px && !(x.y >= 0 && x.y <= cv.height_px)) err(`[${pid}] pin ${x.id} y 坐标越界`)
    }

    // 引脚必须能定位：要么有 layout（脚本按布局算位置），要么有 canvas 绝对坐标
    if (pins.length > 1 && !pm.layout && !pm.canvas) {
      err(`[${pid}] pinmap 有 ${pins.length} 个引脚，但既没有 layout 也没有 canvas 坐标`)
    }
    if (pm.layout && !['single', 'dual'].includes(pm.layout.type)) {
      err(`[${pid}] pinmap.layout.type 非法: ${pm.layout.type}`)
    }
    if (pm.layout?.horizontal != null && typeof pm.layout.horizontal !== 'boolean') {
      err(`[${pid}] pinmap.layout.horizontal 必须是布尔值`)
    }
    if (pm.layout?.horizontal === true && pm.layout.type !== 'dual') {
      err(`[${pid}] pinmap.layout.horizontal=true 只能用于 dual 布局`)
    }
    for (const x of pins) {
      if (!x.id) err(`[${pid}] pinmap 有 pin 缺 id`)
      if (x.side && !['a', 'b', 'left', 'right'].includes(x.side)) {
        err(`[${pid}] pin ${x.id} side 非法: ${x.side}`)
      }
    }

    // 主控板级接口候选脚（自动接线依赖它，不能写错脚名）
    if (pm.interfaces != null) {
      if (typeof pm.interfaces !== 'object' || Array.isArray(pm.interfaces)) {
        err(`[${pid}] pinmap.interfaces 必须是对象`)
      } else {
        const roles = { i2c: ['scl', 'sda'], uart: ['tx', 'rx'], spi: ['sck', 'miso', 'mosi', 'cs'] }
        const usedRefs = new Map()
        for (const [bus, spec] of Object.entries(pm.interfaces)) {
          if (!roles[bus]) {
            err(`[${pid}] pinmap.interfaces 不支持的接口: ${bus}`)
            continue
          }
          if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
            err(`[${pid}] pinmap.interfaces.${bus} 必须是对象`)
            continue
          }
          for (const [role, ref] of Object.entries(spec)) {
            if (!roles[bus].includes(role)) {
              err(`[${pid}] pinmap.interfaces.${bus} 不支持的脚位: ${role}`)
              continue
            }
            if (typeof ref !== 'string' || !ref.trim()) {
              err(`[${pid}] pinmap.interfaces.${bus}.${role} 必须是非空字符串`)
              continue
            }
            const hit = pins.find((x) => {
              const id = String(x.id ?? '').trim().toLowerCase()
              const silk = String(x.silkscreen ?? '').trim().toLowerCase()
              return id === ref.trim().toLowerCase() || silk === ref.trim().toLowerCase()
            })
            if (!hit) {
              err(`[${pid}] pinmap.interfaces.${bus}.${role} 指向不存在的引脚: ${ref}`)
              continue
            }
            const key = String(hit.id)
            const prev = usedRefs.get(key)
            if (prev) err(`[${pid}] pinmap.interfaces.${bus}.${role} 与 ${prev} 用了同一个引脚: ${ref}`)
            else usedRefs.set(key, `${bus}.${role}`)
          }
        }
      }
    }
    // 草图卡片必须能把所有引脚排开：同列/同排最近两个针的间距不能小到叠在一起
    if (pins.length > 1) {
      const layoutPart = { dimensions: p.dimensions, pinmap: pm }
      const raw = baseCardSize(layoutPart)
      const sz = fitCardSize(layoutPart, raw.w, raw.h)
      const placed = pinLayout(layoutPart, sz.w, sz.h)
      if (placed.length !== pins.length) {
        err(`[${pid}] 草图布局只放下 ${placed.length}/${pins.length} 个引脚`)
      } else {
        let minGap = Infinity
        let minPair = ''
        for (let i = 0; i < placed.length; i++) {
          for (let j = i + 1; j < placed.length; j++) {
            const A = placed[i]
            const B = placed[j]
            if (A.x !== B.x && A.y !== B.y) continue
            const d = Math.hypot(A.x - B.x, A.y - B.y)
            if (d > 0 && d < minGap) {
              minGap = d
              minPair = `${A.pin.id}/${B.pin.id}`
            }
          }
        }
        if (minGap < 12) {
          err(`[${pid}] 草图引脚间距过小（${minPair} 仅 ${minGap.toFixed(1)}px，卡片 ${sz.w}×${sz.h}）`)
        }
      }
    }

    const low = pins.filter((x) => x.confidence === 'low').length
    if (low && p.status === 'verified') {
      err(`[${pid}] 有 ${low} 个低置信度引脚，不允许标 verified`)
    }
  }

  // 4/5. 模型与包围盒
  const m = p.model ?? {}
  if (m.geometry && !m.glb) err(`[${pid}] 有 model.geometry 但没写 model.glb`)
  if (m.geometry && !Array.isArray(m.geometry)) err(`[${pid}] model.geometry 必须是数组`)
  if (m.glb) {
    const gp = path.join(dir, m.glb)
    if (!fs.existsSync(gp)) {
      err(`[${pid}] model.glb 指向的文件不存在: ${gp}`)
    } else {
      try {
        const [dx, dy, dz] = readGlbBbox(gp)
        const d = p.dimensions
        const tol = d.bbox_tolerance ?? 0.5
        // glTF: X=长, Y=高, Z=宽
        const pairs = [
          ['length', dx],
          ['height', dy],
          ['width', dz],
        ]
        for (const [key, actual] of pairs) {
          const expect = d[key]
          /**
           * 高度方向允许模型比标称矮：标称高度通常含焊接后的排针，
           * 而模型只建到元件顶面。但如果模型比标称还高，那就是真错了。
           */
          // 反方向也放宽：GLB 里常常留着"焊上排针"的实体（页面可以开关），
          // 那段高度不该算进裸板标称值
          const pinH = p.mechanical?.headers?.render_pins ? (p.mechanical.headers.pin_height_mm ?? 8.5) : 0
          if (key === 'height' && actual > expect && actual - expect <= pinH + tol) {
            console.log(`  bbox height 期望 ${String(expect).padStart(5)}  实际 ${actual.toFixed(2).padStart(6)}  ✓ （多出来的是排针实体）`)
            continue
          }
          if (key === 'height' && actual < expect) {
            console.log(
              `  bbox height 期望 ${String(expect).padStart(5)}  实际 ${actual.toFixed(2).padStart(6)}  ✓ （模型不含针脚，正常）`
            )
            continue
          }
          if (Math.abs(actual - expect) > tol) {
            err(`[${pid}] 模型 ${key}: 期望 ${expect}mm，实际 ${actual.toFixed(2)}mm，超出容差 ${tol}mm`)
          } else {
            console.log(`  bbox ${key.padEnd(6)} 期望 ${String(expect).padStart(5)}  实际 ${actual.toFixed(2).padStart(6)}  ✓`)
          }
        }
      } catch (e) {
        err(`[${pid}] 模型解析失败: ${e.message}`)
      }
    }
  }

  // 6. 机械真值层：这些数字会被拿去开工装，错一个孔位就是一块废夹具
  const mech = p.mechanical
  if (mech) {
    // surveyed = 图纸直标孔位；cad = 模型来自厂商 STEP（外形/开孔是真的，孔位坐标另算）
    if (!['surveyed', 'cad', 'approximate'].includes(mech.grade)) {
      err(`[${pid}] mechanical.grade 只能是 surveyed / cad / approximate，实际 ${mech.grade}`)
    }
    if (!mech.source?.url && !mech.source?.note) {
      warn(`[${pid}] mechanical 没写 source，孔位来源无法追溯`)
    }
    // 铜环是板上本来就有的东西，漏了就是一排黑洞，跟实物对不上
    if (p.model?.geometry?.some?.((g) => g.shape === 'pcb') && p.model.glb) {
      try {
        const names = readGlbNodeNames(path.join(dir, p.model.glb))
        const hasPads = names.includes('pcb-pads')
        const holeCount = (mech.mount_holes ?? []).length + (mech.headers?.rows ?? 0) * (mech.headers?.count ?? 0)
        // 一个孔都没有的板（图纸没画通孔）不该有铜环，也不该被要求有
        if (holeCount && !hasPads) err(`[${pid}] 有机械真值却没有焊盘铜环（GLB 里没有 pcb-pads 节点）`)
        else if (holeCount) console.log(`  焊盘铜环  ${holeCount} 个孔各一圈  ✓`)
      } catch (e) {
        err(`[${pid}] 读 GLB 节点失败: ${e.message}`)
      }
    }
    const o = mech.outline
    if (o) {
      // 多边形板框：顶点必须落在 bbox 里、首尾不能重复、至少 3 点
      if (o.shape === 'polygon') {
        const pts = o.points ?? []
        if (pts.length < 3) err(`[${pid}] mechanical.outline 是 polygon 但顶点不足 3 个`)
        const [fx, fy] = pts[0] ?? []
        const [lx, ly] = pts[pts.length - 1] ?? []
        if (pts.length > 3 && Math.abs(fx - lx) < 1e-6 && Math.abs(fy - ly) < 1e-6) {
          err(`[${pid}] mechanical.outline.points 首尾重复（闭合点要省掉），earcut 会算错`)
        }
        let mx = 0, my = 0
        for (const [x, y] of pts) {
          if (x < -0.01 || y < -0.01 || x > o.length_mm + 0.01 || y > o.width_mm + 0.01) {
            err(`[${pid}] 板框顶点 (${x}, ${y}) 超出 ${o.length_mm}×${o.width_mm}`)
          }
          mx = Math.max(mx, x)
          my = Math.max(my, y)
        }
        if (Math.abs(mx - o.length_mm) > 0.05 || Math.abs(my - o.width_mm) > 0.05) {
          err(`[${pid}] 板框顶点 bbox ${mx}×${my} 与 outline ${o.length_mm}×${o.width_mm} 不符`)
        }
      }
      // 板框必须和 dimensions 对得上。之前 DevKit V1 标 55mm、实际 51.31mm，
      // 老规则只查"模型不能比标称大"，于是错的那个值一直没被发现。
      const tolM = 0.3
      for (const [key, actual] of [
        ['length', o.length_mm],
        ['width', o.width_mm],
      ]) {
        const expect = p.dimensions?.[key]
        if (expect == null) continue
        if (Math.abs(actual - expect) > tolM) {
          err(`[${pid}] mechanical.outline.${key} ${actual} 与 dimensions.${key} ${expect} 不一致（容差 ${tolM}mm）`)
        }
      }
      for (const h of mech.mount_holes ?? []) {
        if (!(h.d > 0)) err(`[${pid}] 安装孔 ${h.label} 没有孔径`)
        if (h.x < 0 || h.x > o.length_mm || h.y < 0 || h.y > o.width_mm) {
          err(`[${pid}] 安装孔 ${h.label}（${h.x}, ${h.y}）落在板框外`)
        }
        // cad = 厂商 STEP/3D 实体直接量出来的坐标，比图纸读数更可信，排在最前
        if (h.pos_source && !['cad', 'drawing', 'photo', 'measured', 'derived', 'assumed'].includes(h.pos_source)) {
          err(`[${pid}] 安装孔 ${h.label} 的 pos_source 取值不认识: ${h.pos_source}`)
        }
      }
      const hd = mech.headers
      if (hd) {
        const alongZ = hd.along === 'z'
        const start = alongZ ? (hd.first_z_mm ?? 0) : (hd.first_x_mm ?? 0)
        const axisLimit = alongZ ? o.width_mm : o.length_mm
        const span = start + (hd.count - 1) * hd.pitch_mm
        if (span > axisLimit + 0.01) {
          err(`[${pid}] 排针超出板框：首脚 ${start} + ${hd.count - 1}×${hd.pitch_mm} = ${span.toFixed(2)} > ${axisLimit}（沿 ${alongZ ? '宽 z' : '长 x'}）`)
        }
        if (hd.row_gap_mm != null) {
          const gapLimit = alongZ ? o.length_mm : o.width_mm
          if (hd.row_gap_mm >= gapLimit) {
            err(`[${pid}] 排距 ${hd.row_gap_mm} 不小于板框对应边长 ${gapLimit}`)
          }
        }
        // 孔数要和 pinmap 的焊盘数一致，不然 3D 上会和引脚图打架
        const pmFile = p.pinmap && path.join(dir, p.pinmap)
        if (pmFile && fs.existsSync(pmFile)) {
          const pm = JSON.parse(fs.readFileSync(pmFile, 'utf8'))
          const nPin = pm.pins?.length ?? 0
          let nExtraHole = 0
          for (const g of hd.extra_groups ?? []) {
            const gid = g.id ?? ''
            if (gid && (pm.pins ?? []).some((p) => p.group === gid)) nExtraHole += (g.rows ?? 1) * g.count
          }
          const nHole = (hd.rows ?? 2) * hd.count + nExtraHole
          if (nPin && nPin !== nHole) {
            err(`[${pid}] 排针孔 ${nHole} 个与 pinmap 的 ${nPin} 个焊盘对不上`)
          }
        }
      }
      // 有 pinmap 却没排针网格：不是错，是"图纸没画孔"，得在页面上讲清楚
      // 舵机/电机这类是引线或自带端子，不是板载排针，不适用该提醒
      if (!mech.headers && p.pinmap && p.subcategory !== 'servo') {
        warn(`[${pid}] 有 pinmap 但 mechanical 里没有排针网格（图纸未画通孔，孔位待实测）`)
      }
      const dxf = path.join(dir, 'model', 'part.dxf')
      if (!fs.existsSync(dxf)) warn(`[${pid}] 有 mechanical 但缺 model/part.dxf，跑一下 npm run assets`)
    }
    if (mech.grade === 'surveyed' && !(mech.mount_holes ?? []).length && !['none', 'unmeasured', 'confirmed_none'].includes(mech.mount_holes_source)) {
      warn(`[${pid}] 标了 surveyed 却没录安装孔`)
    }
    if (mech.mount_holes_source === 'unmeasured' && (mech.mount_holes ?? []).length) {
      err(`[${pid}] 写了 mount_holes_source: unmeasured 却又录了安装孔`)
    }
    if (mech.mount_holes_source === 'none' && (mech.mount_holes ?? []).length) {
      err(`[${pid}] 写了 mount_holes_source: none 却又录了安装孔`)
    }
  }
}

function walkParts(root) {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name === 'part.yaml') out.push(dir)
    }
  }
  if (fs.existsSync(root)) walk(root)
  return [...new Set(out)].sort()
}

const dirs = walkParts(path.join(ROOT, 'parts'))
if (!dirs.length) {
  console.log('没有找到任何零件')
  process.exit(1)
}

for (const d of dirs) {
  console.log(`检查 ${path.relative(ROOT, d)}`)
  checkPart(d)
}

console.log()
for (const w of warnings) console.log(`WARN  ${w}`)
for (const e of errors) console.log(`ERROR ${e}`)
console.log(`\n${dirs.length} 个零件 · ${errors.length} 错误 · ${warnings.length} 警告`)

process.exit(errors.length ? 1 : 0)
