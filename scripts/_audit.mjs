import fs from 'node:fs'
import path from 'node:path'
import YAML from 'js-yaml'
const root = 'parts'
const rows = []
for (const cat of fs.readdirSync(root)) {
  const cp = path.join(root, cat)
  if (!fs.statSync(cp).isDirectory()) continue
  for (const dir of fs.readdirSync(cp)) {
    const f = path.join(cp, dir, 'part.yaml')
    if (!fs.existsSync(f)) continue
    const y = YAML.load(fs.readFileSync(f, 'utf8'))
    const m = y.mechanical ?? {}
    const d = y.dimensions ?? {}
    const h = m.headers
    const L = m.outline?.length_mm, W = m.outline?.width_mm
    let pinSpan = ''
    if (h?.count) {
      const along = h.along === 'z' ? 'z' : 'x'
      const start = along === 'z' ? h.first_z_mm ?? 0 : h.first_x_mm ?? 0
      const end = start + (h.count - 1) * (h.pitch_mm ?? 2.54)
      pinSpan = `${along}:${start.toFixed?.(1) ?? start}-${end.toFixed?.(1) ?? end}`
    }
    rows.push({
      id: y.id, cat, dir,
      dim: [d.length, d.width, d.height].join('×'),
      src: (m.source?.name ?? '').slice(0, 26),
      grade: m.grade ?? '-',
      out: L && W ? `${L}×${W}` : 'none',
      holes: (m.mount_holes ?? []).length,
      hdr: h ? `${h.rows ?? 2}×${h.count ?? '?'}@${h.pitch_mm ?? '?'} ${pinSpan}` : '-',
      hsrc: m.mount_holes_source ?? '-',
    })
  }
}
rows.sort((a, b) => (a.cat + a.id).localeCompare(b.cat + b.id))
for (const r of rows) console.log([r.cat, r.id, r.dim, r.out, r.hdr, 'holes=' + r.holes, r.grade, r.src].join(' | '))
console.log('TOTAL', rows.length)
