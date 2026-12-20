#!/usr/bin/env node
/**
 * 把卡尺量到的孔位灌进 part.yaml 的 mechanical 段。
 *
 * 用法（零件目录可以用缩写，只要能在 parts/ 下唯一匹配到）：
 *   node scripts/holes.mjs h2 --mount "3.5,70.5,3.2  44.76,70.5,3.2  3.5,3.5,3.2  44.76,3.5,3.2"
 *   node scripts/holes.mjs h2 --header "2,22,2.54,5.0,22.86,1.0"
 *   node scripts/holes.mjs h2 --show
 *
 * 坐标口径固定：原点在板左下角（USB 端为 x=0 的方向由 pin_order 说明），Y 朝上，单位 mm。
 * 为什么不用 yaml.dump 回写：那样会把文件里的注释全吃掉，而注释是这个库最值钱的部分。
 * 所以这里只做"定位到 mechanical 段、整块替换 mount_holes / headers"的定点手术。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

function findPart(arg) {
  const parts = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.name === 'part.yaml') parts.push(dir)
    }
  }
  walk(path.join(ROOT, 'parts'))
  if (fs.existsSync(path.join(arg, 'part.yaml'))) return path.resolve(arg)
  const hits = parts.filter((p) => p.includes(arg) || path.basename(p) === arg)
  if (hits.length === 1) return hits[0]
  if (!hits.length) throw new Error(`找不到零件：${arg}`)
  throw new Error(`"${arg}" 匹配到多个：\n${hits.map((h) => '  ' + path.relative(ROOT, h)).join('\n')}`)
}

const args = process.argv.slice(2)
const flags = {}
const rest = []
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) flags[args[i].slice(2)] = args[i + 1]?.startsWith('--') ? true : args[++i]
  else rest.push(args[i])
}
if (!rest.length) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, ''))
  process.exit(1)
}

const dir = findPart(rest[0])
const file = path.join(dir, 'part.yaml')
let text = fs.readFileSync(file, 'utf8')

const num = (v, what) => {
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`${what} 不是数字: ${v}`)
  return n
}

/** 在 mechanical 段里整块替换一个子键；没有就插在 mount_holes 前面 */
function replaceKey(src, key, block) {
  const mechAt = src.indexOf('\nmechanical:')
  if (mechAt < 0) throw new Error('这个零件还没有 mechanical 段，先手工起一段再灌数据')
  const mechEnd = (() => {
    const re = /\n[a-z_]+:/g
    re.lastIndex = mechAt + 1
    const m = re.exec(src)
    return m ? m.index : src.length
  })()
  const seg = src.slice(mechAt, mechEnd)
  const keyRe = new RegExp(`\\n  ${key}:[\\s\\S]*?(?=\\n  [a-z_]+:|$)`)
  if (keyRe.test(seg)) {
    return src.slice(0, mechAt) + seg.replace(keyRe, '\n' + block) + src.slice(mechEnd)
  }
  // 没有这个键：插在 mount_holes 之前（或 mechanical 段末尾）
  const anchor = `\n  mount_holes:`
  if (seg.includes(anchor)) {
    return src.slice(0, mechAt) + seg.replace(anchor, '\n' + block + anchor) + src.slice(mechEnd)
  }
  return src.slice(0, mechEnd) + '\n' + block + src.slice(mechEnd)
}

if (flags.show || (!flags.mount && !flags.header)) {
  const seg = text.slice(text.indexOf('\nmechanical:'))
  const end = seg.slice(1).search(/\n[a-z_]+:/)
  console.log(seg.slice(0, end + 1))
  process.exit(0)
}

if (flags.mount) {
  const list = String(flags.mount)
    .split(/[\s;]+/)
    .filter(Boolean)
    .map((s, i) => {
      const [x, y, d = 3.2, label] = s.split(',')
      return `    - x: ${num(x, `第 ${i + 1} 个孔的 x`).toFixed(2)}
      y: ${num(y, `第 ${i + 1} 个孔的 y`).toFixed(2)}
      d: ${num(d, `第 ${i + 1} 个孔的孔径`).toFixed(2)}
      label: ${label ?? `M${i + 1}`}
      pos_source: ${flags.source ?? 'measured'}`
    })
  const block = `  mount_holes:\n${list.join('\n')}`
  text = replaceKey(text, 'mount_holes', block)
  text = replaceKey(text, 'mount_holes_source', `  mount_holes_source: ${flags.source ?? 'measured'}`)
}

if (flags.header) {
  const [rows, count, pitch, first, gap, drill] = String(flags.header).split(',')
  const block = `  headers:
    rows: ${num(rows, 'rows')}
    count: ${num(count, 'count')}
    pitch_mm: ${num(pitch, 'pitch')}
    row_gap_mm: ${num(gap, 'row_gap')}
    first_x_mm: ${num(first, 'first_x')}
    drill_d_mm: ${num(drill ?? 1, 'drill')}
    drill_source: ${flags.drill_source ?? 'assumed'}
    pin_height_mm: 8.5
    render_pins: true
    pins_shown_by_default: false`
  text = replaceKey(text, 'headers', block)
}

if (flags.grade) {
  const at = text.indexOf('\nmechanical:')
  const before = text.slice(0, at)
  const after = text.slice(at).replace(/\n  grade: \w+/, `\n  grade: ${flags.grade}`)
  text = before + after
}
if (flags.note) text = replaceKey(text, 'caveat', `  caveat: ${flags.note}`)

fs.writeFileSync(file, text)
console.log(`已写入 ${path.relative(ROOT, file)}`)
console.log('接着跑：node scripts/build-assets.mjs && node scripts/validate.mjs')
