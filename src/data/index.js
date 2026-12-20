/**
 * 零件数据装配。
 *
 * 单一真源是 parts/<分类>/<零件>/part.yaml，
 * 同目录的 pinmap.json、board.svg、model/*.glb 按约定自动关联。
 *
 * 加一个零件 = 加一个目录，不用改任何构建脚本。
 */

const yamlFiles = import.meta.glob('../../parts/**/part.yaml', { eager: true })
const jsonFiles = import.meta.glob('../../parts/**/pinmap.json', { eager: true })
const svgFiles = import.meta.glob('../../parts/**/board.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const glbFiles = import.meta.glob('../../parts/**/*.glb', {
  eager: true,
  query: '?url',
  import: 'default',
})
// 厂商 STEP 原件：模型是从它三角化来的，让人能拿回 CAD 自己改夹具
const stepFiles = import.meta.glob('../../parts/**/*.step', {
  eager: true,
  query: '?url',
  import: 'default',
})
// 工装用的 DXF：板框 + 孔位，能被 CAD / 激光切割直接打开
const dxfFiles = import.meta.glob('../../parts/**/*.dxf', {
  eager: true,
  query: '?url',
  import: 'default',
})
// 实拍图存本地：CDN 上的第三方商品图会失效，仓库里存一份才长期可看
const photoFiles = import.meta.glob('../../parts/**/photos/*.{jpg,jpeg,png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
})

/** glob 的键形如 ../../parts/mcu/xxx/part.yaml */
const DIR_RE = /\.\.\/\.\.\/parts\/(.+)\/part\.yaml$/

function lookup(map, dir, file) {
  const direct = map[`../../parts/${dir}/${file}`]
  if (direct !== undefined) return direct
  // 路径规范化有差异时按后缀兜底，避免因写法不同整个零件加载失败
  const hit = Object.keys(map).find((k) => k.endsWith(`/${dir}/${file}`))
  return hit === undefined ? undefined : map[hit]
}

/** 把裸数据组装成页面能直接用的零件对象 */
function buildPart(yamlModule, key) {
  const dir = key.match(DIR_RE)[1]
  // 防御：YAML 插件没生效时拿到的是 URL 字符串，这里直接暴露问题而不是抛 undefined
  const part = yamlModule?.default ?? yamlModule
  if (!part || typeof part !== 'object') {
    throw new Error(`零件数据加载失败（${dir}）：part.yaml 没有被解析成对象，检查 vite.config.js 的 yaml 插件`)
  }

  const pinmap = lookup(jsonFiles, dir, 'pinmap.json')?.default ?? null
  const svg = lookup(svgFiles, dir, 'board.svg') ?? ''
  const glbUrl = part.model?.glb ? lookup(glbFiles, dir, part.model.glb) : undefined
  const dxfUrl = part.mechanical ? lookup(dxfFiles, dir, 'model/part.dxf') : undefined
  const stepUrl = part.model?.vendor?.file ? lookup(stepFiles, dir, part.model.vendor.file) : undefined

  // 照片两种写法都支持：本地 file（推荐）或远程 url（历史数据）
  const photos = (part.photos ?? []).map((ph) => {
    const local = ph.file ? lookup(photoFiles, dir, `photos/${ph.file}`) : undefined
    return { ...ph, url: local ?? ph.url ?? '' }
  })

  return { ...part, dir, pinmap, svg, glbUrl: glbUrl ?? null, dxfUrl: dxfUrl ?? null, stepUrl: stepUrl ?? null, photos }
}

/**
 * 主控排在前面的是"我主用的"，不是字母序。
 * Arduino 按字母永远排第一，但库里真正在用的是 ESP32 系列；
 * 这个权重只影响列表顺序，不影响任何数据。
 */
function mcuRank(p) {
  const t = [p.identity?.chip, p.identity?.series, p.id].filter(Boolean).join(' ').toUpperCase()
  if (/ESP32-?(P4|S3)|ESP32S3/.test(t)) return 0
  if (/ESP32/.test(t)) return 1
  if (/RP2040/.test(t)) return 2
  if (/ATMEGA|ARDUINO/.test(t)) return 9
  return 5
}

const rank = (p) => (p.category === 'mcu' ? mcuRank(p) : 0)

export const parts = Object.entries(yamlFiles)
  .filter(([key]) => DIR_RE.test(key))
  .map(([key, mod]) => buildPart(mod, key))
  .sort((a, b) => {
    // 显式指定 locale：Node（预渲染）和浏览器默认的排序规则不同（拉丁优先 vs 拼音优先），
    // 中文名字的顺序就会对不上，水合时下拉选项和卡片顺序全错位
    if (a.category !== b.category) return a.category.localeCompare(b.category)
    return rank(a) - rank(b) || a.name.localeCompare(b.name, 'zh-CN')
  })

export function findPart(id) {
  return parts.find((p) => p.id === id) ?? null
}

/** 路由用 dir（mcu/xxx）定位，不依赖 yaml 里手写的 id */
export function findPartByDir(dir) {
  return parts.find((p) => p.dir === dir) ?? null
}

/** 全库汇总，给将来的总览页/搜索用 */
export const stats = {
  partCount: parts.length,
  withPinmap: parts.filter((p) => p.pinmap).length,
  withModel: parts.filter((p) => p.model?.status && p.model.status !== 'none').length,
  byCategory: parts.reduce((acc, p) => {
    acc[p.category] = (acc[p.category] ?? 0) + 1
    return acc
  }, {}),
}
