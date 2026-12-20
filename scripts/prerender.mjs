#!/usr/bin/env node
/**
 * 构建期预渲染 + SEO 产物（npm run build 的最后一步，vite build 之后跑）。
 *
 * 纯静态站也要让爬虫不执行 JS 就能拿到每页的正文和独立 meta：
 *   - /                         → dist/index.html
 *   - /ai/                      → dist/ai/index.html（给 AI 的零件库使用说明）
 *   - /<cat>/                   → dist/<cat>/index.html（各分类）
 *   - /<cat>/<slug>/            → dist/<cat>/<slug>/index.html（所有零件）
 *   - /c/<cat>/、/p/<cat>/<slug>/ → 旧地址静态跳转页（canonical + meta refresh 到新路径）
 *   - /sketch/                  → dist/sketch/index.html（SPA 外壳，noindex；草图依赖 localStorage，不进预渲染）
 *   - /review/                  → dist/review/index.html（SPA 外壳，noindex；核查记录依赖 localStorage，不进预渲染）
 *   - 404.html                  → SPA 外壳，GitHub Pages 对未知路径的兜底
 *   - robots.txt / sitemap.xml / .nojekyll
 *
 * 每页注入：title、description、robots、canonical、Open Graph、Twitter Card、JSON-LD。
 * 页面正文由 Vue SSR 生成，浏览器端用 createSSRApp 水合（见 src/main.js）。
 *
 * 环境变量：
 *   BASE_PATH  资源子路径，默认 '/'；GitHub Pages 项目页传 '/<repo>/'
 *   SITE_URL   站点对外地址（含子路径、不带结尾斜杠），如 https://name.github.io/parts-library
 *              不传时：CI 里按 GITHUB_REPOSITORY 推，本地退回 http://localhost:8765
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// 预渲染必须走生产版 Vue / 模板编译器：客户端是生产构建，
// SSR 如果用开发版（Vite 默认通道），两边的 vnode 细节会有出入，水合对不上。
// 必须在动态导入 vite / vue 之前设置。
process.env.NODE_ENV = 'production'
const { createServer } = await import('vite')
const { createSSRApp } = await import('vue')
const { renderToString } = await import('@vue/server-renderer')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')

const normBase = (v) => {
  let s = (v || '').trim() || '/'
  if (!s.startsWith('/')) s = '/' + s
  if (!s.endsWith('/')) s += '/'
  return s
}
const BASE = normBase(process.env.BASE_PATH)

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
const SITE_URL = resolveSiteUrl()

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

function headHtml(meta) {
  const lines = []
  lines.push(`<title>${esc(meta.title)}</title>`)
  lines.push(`<meta name="description" content="${esc(meta.description)}" />`)
  lines.push(
    meta.noindex
      ? '<meta name="robots" content="noindex,follow" />'
      : '<meta name="robots" content="index,follow,max-image-preview:large" />'
  )
  if (meta.canonical) lines.push(`<link rel="canonical" href="${esc(meta.canonical)}" />`)
  lines.push('<meta property="og:site_name" content="零件库" />')
  lines.push('<meta property="og:locale" content="zh_CN" />')
  lines.push(`<meta property="og:type" content="${esc(meta.ogType || 'website')}" />`)
  lines.push(`<meta property="og:title" content="${esc(meta.title)}" />`)
  lines.push(`<meta property="og:description" content="${esc(meta.description)}" />`)
  if (meta.canonical) lines.push(`<meta property="og:url" content="${esc(meta.canonical)}" />`)
  if (meta.image) lines.push(`<meta property="og:image" content="${esc(meta.image)}" />`)
  lines.push(`<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}" />`)
  lines.push(`<meta name="twitter:title" content="${esc(meta.title)}" />`)
  lines.push(`<meta name="twitter:description" content="${esc(meta.description)}" />`)
  if (meta.image) lines.push(`<meta name="twitter:image" content="${esc(meta.image)}" />`)
  if (meta.jsonLd?.length) {
    const payload = JSON.stringify(meta.jsonLd.length === 1 ? meta.jsonLd[0] : meta.jsonLd)
    lines.push(`<script type="application/ld+json" id="ld-json">${payload.replace(/</g, '\\u003c')}</script>`)
  }
  return lines.join('\n    ')
}

/** 往 Vite 产出的 index.html 里替换 head 与 #app 占位 */
function buildPage(template, meta, appHtml) {
  let html = template
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<meta\s+name="robots"[^>]*>\s*/i, '')
  const head = headHtml(meta)
  if (html.includes('<!--seo-->')) html = html.replace('<!--seo-->', head)
  else html = html.replace('</head>', `    ${head}\n  </head>`)
  if (appHtml != null) {
    const marker = '<div id="app"></div>'
    if (!html.includes(marker)) throw new Error('dist/index.html 里找不到 <div id="app"></div> 占位')
    html = html.replace(marker, `<div id="app">${appHtml}</div>`)
  }
  return html
}

function write(rel, content) {
  const file = path.join(DIST, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

/* ---------------- 主流程 ---------------- */

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('没有 dist/index.html，先跑 vite build')
  process.exit(1)
}
const template = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')

/**
 * SSR 在 dev 通道里跑，import.meta.glob(?url) 拿到的是源路径（/parts/.../photos/xx.jpg）；
 * 线上产物里这些文件被 Vite 改名成 /assets/xxx-hash.jpg。用 vite build 输出的 manifest
 * 把它们逐个换回真实文件名，否则爬虫读到的 <img>、下载链接和 og:image 全是 404。
 */
const manifestPath = path.join(DIST, '.vite', 'manifest.json')
let rewriteAssets = (html) => html
if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const pairs = []
  for (const [key, val] of Object.entries(manifest)) {
    if (!val?.file || key.includes('?')) continue
    if (!/^parts\//.test(key)) continue
    const to = `${BASE}${val.file}`
    // SSR 里 import.meta.glob(?url) 给出的路径已经带 base（子路径部署时是 /<repo>/parts/...），
    // 不带 base 的 /parts/... 也一并兜住，避免图片、og:image 被拼成 /<repo>/<repo>/assets/...
    for (const from of new Set([`${BASE}${key}`, `/${key}`])) {
      if (from !== to) pairs.push([from, to])
    }
  }
  // 长的先换：/<repo>/parts/... 比 /parts/... 长，必须先匹配，否则会被截成 /<repo>/<repo>/assets/...
  pairs.sort((a, b) => b[0].length - a[0].length)
  if (pairs.length) {
    const map = new Map(pairs)
    const re = new RegExp(
      pairs.map(([from]) => from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
      'g'
    )
    rewriteAssets = (html) => html.replace(re, (m) => map.get(m) ?? m)
  }
}

const server = await createServer({
  root: ROOT,
  base: BASE,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})

let metaFor
let parts
let CATEGORIES
let App
let routerMod
try {
  ;({ metaFor } = await server.ssrLoadModule('/src/seo.js'))
  ;({ parts } = await server.ssrLoadModule('/src/data/index.js'))
  ;({ CATEGORIES } = await server.ssrLoadModule('/src/data/categories.js'))
  ;({ default: App } = await server.ssrLoadModule('/src/App.vue'))
  routerMod = await server.ssrLoadModule('/src/router.js')

  async function renderAt(routePath) {
    const app = createSSRApp(App)
    const router = routerMod.createAppRouter(routerMod.createMemoryHistory(BASE))
    await router.push(routePath)
    await router.isReady()
    app.use(router)
    return renderToString(app)
  }

  const pages = []
  // 首页
  pages.push({
    path: '/',
    out: 'index.html',
    priority: '1.0',
    info: { name: 'home', params: {}, path: '/' },
  })
  // 给 AI 的使用说明
  pages.push({
    path: '/ai/',
    out: 'ai/index.html',
    priority: '0.6',
    info: { name: 'ai', params: {}, path: '/ai/' },
  })
  // 分类页（只列真有零件的分类）：直接 /<cat>/
  for (const c of CATEGORIES) {
    const n = parts.filter((p) => p.category === c.key).length
    if (!n) continue
    pages.push({
      path: `/${c.key}/`,
      out: `${c.key}/index.html`,
      priority: '0.7',
      info: { name: 'category', params: { cat: c.key }, path: `/${c.key}/` },
    })
  }
  // 零件页：直接 /<cat>/<slug>/
  for (const p of parts) {
    const [cat, slug] = p.dir.split('/')
    if (!cat || !slug) throw new Error(`零件目录层级不对：${p.dir}`)
    pages.push({
      path: `/${cat}/${slug}/`,
      out: `${cat}/${slug}/index.html`,
      priority: '0.8',
      info: { name: 'part', params: { cat, slug }, path: `/${cat}/${slug}/` },
    })
  }

  /** 旧 /c、/p 路径的静态跳转页：无 JS 用 meta refresh，有 JS 保留 query/hash 并 canonical 到新地址 */
  function legacyRedirectHtml(newRel) {
    const target = `${BASE}${newRel}`
    const canonical = `${SITE_URL}/${newRel}`
    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>页面已迁移 - 零件库</title>
  <meta name="robots" content="noindex,follow" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta http-equiv="refresh" content="0; url=${esc(target)}" />
  <script>location.replace(${JSON.stringify(target)} + location.search + location.hash)</script>
</head>
<body>页面已迁移到 <a href="${esc(target)}">${esc(canonical)}</a></body>
</html>
`
  }

  const t0 = Date.now()
  const urls = []
  for (const pg of pages) {
    const appHtml = await renderAt(pg.path)
    const meta = metaFor(pg.info, SITE_URL)
    write(pg.out, rewriteAssets(buildPage(template, meta, appHtml)))
    urls.push({ loc: `${SITE_URL}${pg.path}`, priority: pg.priority })
  }

  // 旧 URL 兼容：/c/<cat>/ → /<cat>/，/p/<cat>/<slug>/ → /<cat>/<slug>/
  for (const c of CATEGORIES) {
    if (!parts.some((p) => p.category === c.key)) continue
    write(`c/${c.key}/index.html`, legacyRedirectHtml(`${c.key}/`))
  }
  for (const p of parts) {
    const [cat, slug] = p.dir.split('/')
    if (!cat || !slug) continue
    write(`p/${cat}/${slug}/index.html`, legacyRedirectHtml(`${cat}/${slug}/`))
  }

  // 草图页 & 404：只发 SPA 外壳（空 #app），由客户端按 location 挂载
  write(
    'sketch/index.html',
    buildPage(template, metaFor({ name: 'sketch', params: {}, path: '/sketch/' }, SITE_URL), null)
  )
  write(
    'review/index.html',
    buildPage(template, metaFor({ name: 'review', params: {}, path: '/review/' }, SITE_URL), null)
  )
  write(
    '404.html',
    buildPage(
      template,
      {
        title: '页面没找到 - 零件库',
        description: '你访问的页面不存在，回零件库首页看看。',
        canonical: '',
        noindex: true,
        jsonLd: [],
      },
      null
    )
  )

  // sitemap
  const today = new Date().toISOString().slice(0, 10)
  const sitemap =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map(
        (u) =>
          `  <url>\n    <loc>${esc(u.loc)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
      )
      .join('\n') +
    '\n</urlset>\n'
  write('sitemap.xml', sitemap)

  write(
    'robots.txt',
    `User-agent: *\nAllow: /\nDisallow: ${BASE}sketch/\nDisallow: ${BASE}review/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`
  )

  // GitHub Pages 默认跑 Jekyll，会忽略下划线开头的文件；放个 .nojekyll 关掉
  write('.nojekyll', '')
  // Vite manifest 只给上面资源换名用，不发布到线上
  fs.rmSync(path.join(DIST, '.vite'), { recursive: true, force: true })

  console.log(
    `预渲染完成：${pages.length} 页（首页 1 · AI 1 · 分类 ${pages.length - 2 - parts.length} · 零件 ${parts.length}）+ sketch/review/404 外壳 + 旧 /c、/p 跳转页，${Date.now() - t0} ms`
  )
  console.log(`  base=${BASE}  site=${SITE_URL}`)
} catch (e) {
  console.error('预渲染失败：', e.message)
  console.error(e.stack?.split('\n').slice(0, 6).join('\n'))
  await server.close()
  process.exit(1)
} finally {
  await server.close()
}