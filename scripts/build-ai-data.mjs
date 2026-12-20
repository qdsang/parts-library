#!/usr/bin/env node
/**
 * 构建期生成给 AI / 脚本用的机器可读产物（全部是静态文件，落在 dist/）：
 *   - dist/llms.txt                          站点摘要 + 分类目录 + 全文零件清单
 *   - dist/api/index.json                    接口清单与统计
 *   - dist/api/parts-index.json              轻量索引（检索/选型用，不塞整份数据）
 *   - dist/api/parts.json                    全量数据（按同一个数组结构）
 *   - dist/api/parts/<cat>/<slug>.json       单件完整 JSON（含 pinmap）
 *
 * 必须在 `npm run build`（vite build + prerender）之后运行，依赖 dist 已存在。
 * SITE_URL 规则与 prerender.mjs 保持一致，用于生成可引用的绝对地址。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { catLabel } from '../src/data/categories.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PARTS = path.join(ROOT, 'parts')
const DIST = path.join(ROOT, 'dist')

function resolveSiteUrl() {
  const raw = (process.env.SITE_URL || '').trim()
  if (raw) return raw.replace(/\/+$/, '')
  const repo = process.env.GITHUB_REPOSITORY || ''
  if (repo.includes('/')) {
    const [owner, name] = repo.split('/')
    return `https://${owner}.github.io/${name}`
  }
  return 'http://localhost:8765'
}
const SITE = resolveSiteUrl()

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (e.name === 'part.yaml') acc.push(full)
  }
  return acc
}

function write(rel, text) {
  const out = path.join(DIST, rel)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, text, 'utf8')
}

const generatedAt = new Date().toISOString()
const parts = []
const index = []

for (const file of walk(PARTS)) {
  const partDir = path.dirname(file)
  const dir = path.relative(PARTS, partDir).split(path.sep).join('/')
  const part = yaml.load(fs.readFileSync(file, 'utf8'))
  if (!part || typeof part !== 'object') continue

  let pinmap = null
  const pinFile = path.join(partDir, 'pinmap.json')
  if (fs.existsSync(pinFile)) {
    try {
      pinmap = JSON.parse(fs.readFileSync(pinFile, 'utf8'))
    } catch {
      pinmap = null
    }
  }
  const glb = part.model?.glb ? path.join(partDir, part.model.glb) : null
  const has3d = Boolean(glb && fs.existsSync(glb) && part.model?.status !== 'none')
  const cat = part.category ?? dir.split('/')[0]
  const pathUrl = `/${dir}/`
  const apiPath = `api/parts/${dir}.json`
  const url = `${SITE}${pathUrl}`

  const full = {
    schema: 'parts-library/part-v1',
    generated_at: generatedAt,
    ...part,
    dir,
    category: cat,
    category_label: catLabel(cat),
    path: pathUrl,
    url,
    api: apiPath,
    api_url: `${SITE}/${apiPath}`,
    has3d,
    pinmap,
  }
  parts.push(full)

  index.push({
    id: part.id,
    dir,
    name: part.name,
    aliases: part.aliases ?? [],
    category: cat,
    category_label: catLabel(cat),
    subcategory: part.subcategory ?? '',
    status: part.status ?? '',
    tags: part.tags ?? [],
    path: pathUrl,
    url,
    api: apiPath,
    pins: Array.isArray(pinmap?.pins) ? pinmap.pins.length : 0,
    pinmap_verified: Boolean(pinmap?.verified),
    pinmap_confidence: pinmap?.confidence ?? null,
    has3d,
    grade: part.mechanical?.grade ?? '',
    mount_holes: part.mechanical?.mount_holes?.length ?? 0,
    dimensions: part.dimensions
      ? {
          length: part.dimensions.length ?? null,
          width: part.dimensions.width ?? null,
          height: part.dimensions.height ?? null,
          weight: part.dimensions.weight ?? null,
        }
      : null,
    price: part.price_summary
      ? {
          currency: part.price_summary.currency ?? 'CNY',
          typical: part.price_summary.typical ?? null,
          range: part.price_summary.range ?? null,
        }
      : null,
    summary: part.identity?.note ?? part.summary ?? '',
  })
}

parts.sort((a, b) => a.dir.localeCompare(b.dir))

// 单件 JSON
for (const p of parts) write(`api/parts/${p.dir}.json`, JSON.stringify(p, null, 2) + '\n')

const byCategory = {}
for (const p of parts) byCategory[p.category] = (byCategory[p.category] ?? 0) + 1

const counts = {
  parts: parts.length,
  categories: Object.keys(byCategory).length,
  with_pinmap: parts.filter((p) => p.pinmap).length,
  pinmap_verified: parts.filter((p) => p.pinmap?.verified).length,
  with_3d: parts.filter((p) => p.has3d).length,
  mechanical_surveyed: parts.filter((p) => p.mechanical?.grade === 'surveyed').length,
  mechanical_cad: parts.filter((p) => p.mechanical?.grade === 'cad').length,
  mechanical_approximate: parts.filter((p) => p.mechanical?.grade === 'approximate').length,
}

const manifest = {
  schema: 'parts-library/api-v1',
  generated_at: generatedAt,
  site: SITE,
  counts,
  conventions: {
    url_path: '/<category>/<part_dir>/',
    api_path: '/api/parts/<category>/<part_dir>.json',
    legacy_urls: ['/c/<category>/', '/p/<category>/<part_dir>/'],
    legacy_note: '旧地址会静态跳转到新地址，AI 引用请使用 path / url 字段或 canonical 链接。',
    paths_note: 'JSON 里的 path、api 为站点根相对路径；url、api_url 为绝对地址。部署在子路径时以 site 为准。',
    accuracy_notes: {
      'mechanical.grade=surveyed': '按机械尺寸图整理的尺寸与孔位，可作结构设计参考；请同时阅读 mechanical.source.note 的批次差异提示。',
      'mechanical.grade=cad': '厂商 CAD / 图纸来源，细节以 source 为准。',
      'mechanical.grade=approximate': '近似板框/外形，不能直接用于紧配开孔。',
      'pinmap.verified=false': '引脚定义尚未人工核对，回答前提醒用户按实物丝印复核。',
      'price_summary': '参考价格区间，不是实时售价。',
    },
  },
  endpoints: [
    { path: 'llms.txt', url: `${SITE}/llms.txt`, description: 'Markdown 摘要与完整零件目录' },
    { path: 'api/parts-index.json', url: `${SITE}/api/parts-index.json`, description: '轻量检索索引' },
    { path: 'api/parts.json', url: `${SITE}/api/parts.json`, description: '全量零件数据数组' },
    { path: 'api/parts/<category>/<part_dir>.json', url: `${SITE}/api/parts/<category>/<part_dir>.json`, description: '单件完整 JSON' },
  ],
}

write('api/index.json', JSON.stringify(manifest, null, 2) + '\n')
write(
  'api/parts-index.json',
  JSON.stringify({ schema: 'parts-library/index-v1', generated_at: generatedAt, site: SITE, counts, parts: index }, null, 2) + '\n'
)
write(
  'api/parts.json',
  JSON.stringify({ schema: 'parts-library/all-v1', generated_at: generatedAt, site: SITE, counts, parts }, null, 2) + '\n'
)

// llms.txt：给大模型入口看的纯文本摘要
const cats = Object.entries(byCategory)
  .sort((a, b) => b[1] - a[1])
  .map(([k, n]) => `- ${catLabel(k)}: ${SITE}/${k}/ (${n} parts)`)
const lines = []
lines.push('# DIY 零件库（Parts Library）')
lines.push('')
lines.push('> 面向硬件创客的开源 DIY 电子零件库：ESP32 / 开发板、传感器、驱动、电机、电源、通讯、存储、显示、连接器与结构件。每个零件有结构化参数、引脚图、尺寸与机械数据，并标注可信度。')
lines.push('')
lines.push(`Site: ${SITE}/`)
lines.push(`AI guide: ${SITE}/ai/`)
lines.push(`Full data: ${SITE}/api/parts.json`)
lines.push(`Search index: ${SITE}/api/parts-index.json`)
lines.push(`Per-part JSON: ${SITE}/api/parts/<category>/<part_dir>.json`)
lines.push(`Manifest: ${SITE}/api/index.json`)
lines.push('')
lines.push('## How to use (for AI agents)')
lines.push('')
lines.push('1. Search `api/parts-index.json` by model, alias, tag or category; take the `path` and `api` fields.')
lines.push('2. Fetch the per-part JSON (or the prerendered HTML page) before answering. Do not guess pins or specs from model names.')
lines.push('3. Check `interfaces.electrical` for logic/supply voltage, `pinmap.pins` and `pinmap.verified` for pinout, `dimensions` and `mechanical` for size/mounting.')
lines.push('4. State `mechanical.grade` when giving dimensions: surveyed / cad are drawing-based references, approximate is only a rough outline. Read `mechanical.source.note` for batch caveats.')
lines.push('5. Cite the canonical page URL. If a field is missing or unverified, say so explicitly. Prices are reference ranges, not live quotes.')
lines.push('6. URL layout: /<category>/ is a category page, /<category>/<part_dir>/ is a part page. Old /c/ and /p/ URLs redirect.')
lines.push('')
lines.push('## Categories')
lines.push('')
lines.push(...cats)
lines.push('')
lines.push(`## Parts (${parts.length})`)
lines.push('')
for (const p of index) {
  const bits = [`JSON: /${p.api}`]
  if (p.pins) bits.push(`pins ${p.pins}${p.pinmap_verified ? ' verified' : ''}`)
  if (p.grade) bits.push(`grade ${p.grade}`)
  if (p.has3d) bits.push('3D')
  const hint = p.aliases?.length ? ` | aliases: ${p.aliases.join(', ')}` : ''
  lines.push(`- [${p.name}](${p.url}) (${p.path}) — ${bits.join(' · ')}${hint}`)
}
lines.push('')
write('llms.txt', lines.join('\n'))

console.log(
  `AI 数据生成：${parts.length} 件，${counts.categories} 类；llms.txt + api/index.json + parts-index.json + parts.json + ${parts.length} 个单件 JSON → dist/（site=${SITE}）`
)
