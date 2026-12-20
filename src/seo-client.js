/**
 * 浏览器端路由切换时同步 <head>：标题、描述、规范链接、OG/Twitter 卡片、JSON-LD。
 * 首屏的静态 head 由 scripts/prerender.mjs 在构建期写好，这里保证站内点击跳转后同样准确。
 */
import { metaFor } from './seo.js'

function upsertMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`)
  if (!content) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

export function applySeo(route) {
  const baseDir = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  const siteUrl = `${location.origin}${baseDir}`
  const meta = metaFor({ name: route.name, params: route.params, path: route.path }, siteUrl)

  document.title = meta.title
  upsertMeta('name', 'description', meta.description)
  upsertMeta('name', 'robots', meta.noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large')

  let link = document.head.querySelector('link[rel="canonical"]')
  if (meta.canonical) {
    if (!link) {
      link = document.createElement('link')
      link.setAttribute('rel', 'canonical')
      document.head.appendChild(link)
    }
    link.setAttribute('href', meta.canonical)
  } else {
    link?.remove()
  }

  upsertMeta('property', 'og:type', meta.ogType || 'website')
  upsertMeta('property', 'og:title', meta.title)
  upsertMeta('property', 'og:description', meta.description)
  upsertMeta('property', 'og:url', meta.canonical || '')
  upsertMeta('property', 'og:image', meta.image || '')
  upsertMeta('name', 'twitter:card', meta.image ? 'summary_large_image' : 'summary')
  upsertMeta('name', 'twitter:title', meta.title)
  upsertMeta('name', 'twitter:description', meta.description)
  upsertMeta('name', 'twitter:image', meta.image || '')

  let ld = document.getElementById('ld-json')
  if (meta.jsonLd?.length) {
    if (!ld) {
      ld = document.createElement('script')
      ld.type = 'application/ld+json'
      ld.id = 'ld-json'
      document.head.appendChild(ld)
    }
    ld.textContent = JSON.stringify(meta.jsonLd.length === 1 ? meta.jsonLd[0] : meta.jsonLd)
  } else {
    ld?.remove()
  }
}
