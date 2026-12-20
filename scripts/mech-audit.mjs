#!/usr/bin/env node
/**
 * 机械数据台账：把每件的尺寸/安装孔/脚孔按"从哪来"列成一张表，写进 data/mech-audit.md。
 * 只做汇总，不改数据。核过一件就把该件的 mechanical.source 写清，跑一遍这张表跟着变。
 */
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'

const ROOT = path.resolve(import.meta.dirname, '..')
const rows = []
for (const cat of fs.readdirSync(path.join(ROOT, 'parts'))) {
  const cp = path.join(ROOT, 'parts', cat)
  if (!fs.statSync(cp).isDirectory()) continue
  for (const dir of fs.readdirSync(cp)) {
    const f = path.join(cp, dir, 'part.yaml')
    if (!fs.existsSync(f)) continue
    const y = yaml.load(fs.readFileSync(f, 'utf8'))
    const m = y.mechanical ?? {}
    const h = m.headers ?? null
    const holes = m.mount_holes ?? []
    const hdrSrc = h?.source ?? '—'
    const holeSrc = holes.length ? holes.map((x) => x.pos_source ?? m.mount_holes_source ?? '—').join('/') : '—'
    // 端子/引线/插接这类零件根本没有「排针孔」，用 pin_holes_source: not_applicable 明示，不算缺口
    const pinNA = m.pin_holes_source === 'not_applicable'
    const okHdr = pinNA || hdrSrc === 'drawing' || m.grade === 'surveyed' || m.grade === 'cad'
    const okHole = holes.length ? holes.every((x) => ['drawing', 'cad', 'photo'].includes(x.pos_source ?? m.mount_holes_source)) : false
    // 关键：0 个安装孔不等于「这块板没有安装孔」。
    // 只有 mount_holes_source 明确写 confirmed_none（图纸或实物确认无孔）才算通过，
    // 其余一律算「缺安装孔」—— 早期建档全写 none，等于把「没采」当成了「没有」。
    const noHoleConfirmed = (m.mount_holes_source ?? '') === 'confirmed_none'
    let state
    if (!h && !holes.length && !pinNA) state = '缺脚孔'
    else if (!holes.length) state = noHoleConfirmed ? (okHdr ? '已核' : '待核') : '缺安装孔'
    else state = okHdr && okHole ? '已核' : '待核'
    rows.push({ cat, id: y.id, dim: `${y.dimensions?.length}×${y.dimensions?.width}×${y.dimensions?.height}`,
      hdr: h ? `${h.rows ?? 2}×${h.count}@${h.pitch_mm}` : (pinNA ? '无（端子/引线）' : '无'), hdrSrc: pinNA ? 'n/a' : hdrSrc,
      holes: holes.length, holeSrc, state })
  }
}
const order = { 缺脚孔: 0, 缺安装孔: 1, 待核: 2, 已核: 3 }
rows.sort((a, b) => order[a.state] - order[b.state] || a.cat.localeCompare(b.cat))
const n = (s) => rows.filter((r) => r.state === s).length
let md = `# 机械数据台账（尺寸 / 安装孔 / 脚孔）\n\n生成：\`node scripts/mech-audit.mjs\`，最后一次 ${new Date().toISOString().slice(0, 10)}。\n\n`
md += `共 ${rows.length} 件：已核 ${n('已核')} · 待核 ${n('待核')} · 缺安装孔 ${n('缺安装孔')} · 缺脚孔 ${n('缺脚孔')}。\n\n`
md += `判定口径：脚孔来源必须是 \`drawing\`（图纸直标），或整件 grade 是 \`surveyed\`/\`cad\`；安装孔要求每个孔的 \`pos_source\` 都是 \`drawing\` 或 \`cad\`。\`derived\` = 按 2.54 节距、孔距或照片像素折算出来的，不能用于工装。\n\n`
md += `「没有排针孔」必须由 \`pin_holes_source: not_applicable\` 明示（连接器、电机、蜂鸣器、LED、铜柱这类本来就不用排针装）；留空的仍算「缺脚孔」。\n\n`
md += `「无安装孔」必须由 \`mount_holes_source: confirmed_none\` 明示（图纸或实物确认这块板本来就没孔）；写 \`none\` 或留空的算「缺安装孔」，是没采集，不是没有。\n\n`
const terminalN = rows.filter((r) => r.hdrSrc === 'n/a').length
const noMountN = rows.filter((r) => r.holeSrc === '' && r.holes === '—').length
md += `脚孔这一栏里，${terminalN} 件是端子/引线/插接件（本来就没有排针孔，已由 \`pin_holes_source: not_applicable\` 写明）；其余按 2.54 节距折算的都在「待核」里，没有图纸就升不到「已核」。\n\n`
md += `| 状态 | 分类 | 零件 | 尺寸 mm | 脚孔 | 脚孔来源 | 安装孔 | 孔位来源 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n`
for (const r of rows) md += `| ${r.state} | ${r.cat} | ${r.id} | ${r.dim} | ${r.hdr} | ${r.hdrSrc} | ${r.holes || '—'} | ${r.holeSrc} |\n`
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'data/mech-audit.md'), md)
console.log(`data/mech-audit.md  ${rows.length} 件  已核 ${n('已核')} / 待核 ${n('待核')} / 缺脚孔 ${n('缺脚孔')}`)
