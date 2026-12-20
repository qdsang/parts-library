/**
 * 全站 SEO 元信息：标题、描述、规范链接、社交卡片、结构化数据（JSON-LD）。
 *
 * 同一份函数两处用：
 *   - scripts/prerender.mjs 构建期生成静态 <head>（爬虫不跑 JS 也能读到）；
 *   - src/main.js 路由切换后更新 document.title / meta（站内跳转不刷新也保持准确）。
 *
 * 约定：siteUrl 不带结尾斜杠，且已包含子路径（GitHub Pages 项目页的 /<repo>）。
 */
import { site } from './data/site.js'
import { parts, findPartByDir } from './data/index.js'
import { CATEGORIES, catLabel } from './data/categories.js'
import { coverOf } from './data/covers.js'

const SITE_NAME = site.name
const HOME_TITLE = `${SITE_NAME} · DIY 电子零件与开发板参数、引脚图、3D 模型`

/** 头像/分享卡片兜底图：取第一件有实拍的零件 */
const DEFAULT_IMAGE = (() => {
  for (const p of parts) {
    const u = coverOf(`/${p.dir}`)
    if (u) return u
  }
  return ''
})()

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

function partImage(p) {
  const front = p.photos?.find((x) => /front|01-/.test(x.file ?? '')) ?? p.photos?.[0]
  return front?.url || coverOf(`/${p.dir}`) || DEFAULT_IMAGE
}

function partDescription(p) {
  const bits = []
  const note = p.identity?.note?.trim().split('\n')[0]
  if (note) bits.push(clip(note, 62))
  const pinCount = p.breakout?.exposed_count ?? (p.pinmap?.pins?.length ?? 0)
  if (pinCount) bits.push(`${pinCount} 脚`)
  if (p.dimensions?.length) {
    const d = p.dimensions
    bits.push(d.width && d.height ? `尺寸 ${d.length}×${d.width}×${d.height} mm` : `长度 ${d.length} mm`)
  }
  const r = p.price_summary?.range
  if (Array.isArray(r) && r.length === 2 && typeof r[0] === 'number') {
    bits.push(r[0] === r[1] ? `参考价 ¥${r[0]}` : `参考价 ¥${r[0]}–${r[1]}`)
  }
  const alias = p.aliases?.length ? `（${p.aliases.slice(0, 2).join(' / ')}）` : ''
  const head = `${p.name}${alias}：`
  const tail = '附引脚图、规格参数、3D 模型与实物照片。'
  // 预算：整条描述控制在 ~150 字以内，超了就逐个裁掉要点
  let body = ''
  for (const b of bits) {
    const next = body ? `${body}；${b}` : b
    if (head.length + next.length + tail.length > 150) break
    body = next
  }
  return body ? `${head}${body}。${tail}` : `${head}${tail}`
}

export function metaFor(route, siteUrl = '') {
  const abs = (path) => (siteUrl ? `${siteUrl}${path}` : path)
  const origin = (() => {
    try {
      return new URL(siteUrl).origin
    } catch {
      return ''
    }
  })()
  const absAsset = (url) => {
    if (!url) return ''
    if (/^https?:\/\//.test(url)) return url
    if (url.startsWith('/')) return origin ? `${origin}${url}` : url
    return url
  }

  const name = route?.name ?? 'home'
  const params = route?.params ?? {}

  /* ---------- 零件页 ---------- */
  if (name === 'part') {
    const p = findPartByDir(`${params.cat}/${params.slug}`)
    if (p) {
      const path = `/${p.dir}/`
      const url = abs(path)
      const label = catLabel(p.category)
      const description = partDescription(p)
      const image = absAsset(partImage(p))
      const jsonLd = [
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: '全部零件', item: abs('/') },
            { '@type': 'ListItem', position: 2, name: label, item: abs(`/${p.category}/`) },
            { '@type': 'ListItem', position: 3, name: p.name, item: url },
          ],
        },
      ]
      const product = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.name,
        ...(p.aliases?.length ? { alternateName: p.aliases.slice(0, 4) } : {}),
        description,
        category: label,
        url,
        ...(image ? { image: [image] } : {}),
        ...(p.identity?.vendor ? { brand: { '@type': 'Brand', name: p.identity.vendor } } : {}),
        ...(p.identity?.chip ? { mpn: p.identity.chip } : {}),
      }
      const r = p.price_summary?.range
      if (Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1])) {
        product.offers = {
          '@type': 'AggregateOffer',
          priceCurrency: 'CNY',
          lowPrice: r[0],
          highPrice: r[1],
          offerCount: p.offers?.length || 1,
          url,
        }
      }
      jsonLd.push(product)
      return {
        title: `${p.name} · 参数、引脚图与 3D 模型 - ${SITE_NAME}`,
        description,
        canonical: url,
        canonicalPath: path,
        image,
        type: 'product',
        ogType: 'article',
        jsonLd,
      }
    }
  }

  /* ---------- 分类页 ---------- */
  if (name === 'category') {
    const key = params.cat
    const c = CATEGORIES.find((x) => x.key === key)
    const list = parts.filter((p) => p.category === key)
    if (c && list.length) {
      const path = `/${key}/`
      const url = abs(path)
      const names = []
      let used = 0
      for (const p of list) {
        if (used + p.name.length > 64 && names.length >= 3) break
        names.push(p.name)
        used += p.name.length + 1
      }
      const description = `${SITE_NAME}「${c.label}」分类共收录 ${list.length} 件：${names.join('、')}${names.length < list.length ? ' 等' : ''}。每件都有引脚图、规格参数、3D 模型、实物照片与参考价格。`
      const firstWithImg = list.map((p) => partImage(p)).find(Boolean) || DEFAULT_IMAGE
      return {
        title: `${c.label}（${list.length} 件）· 引脚图、参数与 3D 模型 - ${SITE_NAME}`,
        description,
        canonical: url,
        canonicalPath: path,
        image: absAsset(firstWithImg),
        ogType: 'website',
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: '全部零件', item: abs('/') },
              { '@type': 'ListItem', position: 2, name: c.label, item: url },
            ],
          },
          {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: `${c.label} - ${SITE_NAME}`,
            description,
            url,
            mainEntity: {
              '@type': 'ItemList',
              numberOfItems: list.length,
              itemListElement: list.map((p, i) => ({
                '@type': 'ListItem',
                position: i + 1,
                name: p.name,
                url: abs(`/${p.dir}/`),
              })),
            },
          },
        ],
      }
    }
  }

  /* ---------- 给 AI 用的使用说明 ---------- */
  if (name === 'ai') {
    return {
      title: `给 AI 用：零件库使用说明与数据接口 - ${SITE_NAME}`,
      description:
        'AI 如何检索和使用零件库：URL 规则、可机读 JSON 接口、引脚/电压/机械精度字段说明、引用与防幻觉约束，以及可直接复制的提示词模板。',
      canonical: abs('/ai/'),
      canonicalPath: '/ai/',
      ogType: 'article',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: '全部零件', item: abs('/') },
            { '@type': 'ListItem', position: 2, name: '给 AI 用', item: abs('/ai/') },
          ],
        },
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: `给 AI 用：零件库使用说明 - ${SITE_NAME}`,
          url: abs('/ai/'),
          inLanguage: 'zh-CN',
          about: '供 AI 助手检索、引用和校验 DIY 电子零件数据的使用说明',
        },
      ],
    }
  }

  /* ---------- 草图页（不进索引） ---------- */
  if (name === 'sketch') {
    return {
      title: `连线草图 - ${SITE_NAME}`,
      description: '在浏览器里给零件摆位置、拉线、自动正交走线并导出 PNG / SVG 的连线草图工具。',
      canonical: '',
      canonicalPath: '/sketch/',
      noindex: true,
      jsonLd: [],
    }
  }

  /* ---------- 资料核查台（内部工作页，不进索引） ---------- */
  if (name === 'review') {
    return {
      title: `资料核查台 - ${SITE_NAME}`,
      description: '逐件快速检验零件资料、对照引脚图/实物/3D 并打标签，汇总问题反馈的核查工作台。',
      canonical: '',
      canonicalPath: '/review/',
      noindex: true,
      jsonLd: [],
    }
  }

  /* ---------- 首页 ---------- */
  const cats = CATEGORIES.map((c) => ({ ...c, count: parts.filter((p) => p.category === c.key).length })).filter((c) => c.count)
  const description = `DIY 零件库，收录 ${parts.length} 件常用电子模块与开发板（${cats
    .slice(0, 4)
    .map((c) => c.label)
    .join('、')}等），提供引脚图、规格参数、机械尺寸、3D 模型下载与参考价格。`
  return {
    title: HOME_TITLE,
    description,
    canonical: abs('/'),
    canonicalPath: '/',
    image: absAsset(DEFAULT_IMAGE),
    ogType: 'website',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: SITE_NAME,
        alternateName: site.nameEn,
        url: abs('/'),
        description,
        inLanguage: 'zh-CN',
      },
    ],
  }
}