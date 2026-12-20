/**
 * 首页缩略图。
 *
 * 照片是 `import.meta.glob(?url)` 拿到的：构建时 Vite 给每个文件生成带 hash 的 URL。
 * 所以这里只建一张"零件目录 → 文件名 + URL"的表，卡片按 `/<cat>/<slug>` 反查，
 * 图片本身仍然走 <img loading="lazy">，首屏不会一次拉四十张。
 *
 * 排序按文件名（01-detail.jpg 排第一），和详情页照片条的默认顺序一致。
 */
const files = import.meta.glob('../../parts/**/photos/*.{jpg,jpeg,png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
})

/** dir（mcu/esp32-c3-supermini）→ [[文件名, url], ...] */
const byDir = new Map()
for (const [key, url] of Object.entries(files)) {
  const m = key.match(/parts\/([^/]+)\/([^/]+)\/photos\/([^/]+)$/)
  if (!m) continue
  const dir = `${m[1]}/${m[2]}`
  if (!byDir.has(dir)) byDir.set(dir, [])
  byDir.get(dir).push([m[3], url])
}
for (const arr of byDir.values()) arr.sort((a, b) => a[0].localeCompare(b[0], 'en'))

/** 传入索引里的 path（/mcu/esp32-c3-supermini），拿第一张照片 */
export function coverOf(path) {
  const dir = String(path ?? '').replace(/^\/+/, '').replace(/^p\//, '').replace(/\/+$/, '')
  return byDir.get(dir)?.[0]?.[1] ?? ''
}
