import { createRouter, createWebHistory, createMemoryHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'

/**
 * HTML5 History 路由（去掉 /c、/p 前缀，路径直接就是分类和零件）：
 *   - 首页：/
 *   - 分类页：/<cat>/              例：/motor/
 *   - 零件页：/<cat>/<slug>/       例：/motor/sg90-servo/
 *   - AI 说明：/ai/
 *   - 草图 / 核查台：/sketch、/review
 * 构建期预渲染成真实目录与 index.html；旧链接 /c/<cat>/、/p/<cat>/<slug>/ 做兼容重定向。
 *
 * base 跟着 Vite 的 import.meta.env.BASE_URL 走：项目页 /<repo>/、自定义域 / 都对。
 */
export const routes = [
  { path: '/', name: 'home', component: HomeView },
  {
    path: '/ai',
    name: 'ai',
    component: () => import('./views/AiView.vue'),
  },
  {
    // 连线草图：独立整页，不复用详情页的栏宽；不进搜索引擎（noindex）
    path: '/sketch',
    name: 'sketch',
    component: () => import('./views/SketchView.vue'),
  },
  {
    // 资料核查台：内部工作页，逐件核对并打标签；不进搜索引擎（noindex）
    path: '/review',
    name: 'review',
    component: () => import('./views/ReviewView.vue'),
  },
  // 旧 URL 兼容：/c/motor/ → /motor/，/p/motor/sg90-servo/ → /motor/sg90-servo/
  {
    path: '/c/:cat',
    redirect: (to) => ({ path: `/${to.params.cat}/`, query: to.query, hash: to.hash }),
  },
  {
    path: '/p/:cat/:slug',
    redirect: (to) => ({ path: `/${to.params.cat}/${to.params.slug}/`, query: to.query, hash: to.hash }),
  },
  {
    // 零件页：直接两级路径 /<分类>/<零件目录>/
    path: '/:cat/:slug',
    name: 'part',
    component: () => import('./views/PartView.vue'),
    props: true,
  },
  {
    // 分类页：直接以分类 key 作路径 /<cat>/
    path: '/:cat',
    name: 'category',
    component: HomeView,
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const HOME_LIKE = new Set(['home', 'category'])

/**
 * 换页面一律回到顶部；例外：
 *  - 首页 ↔ 分类页（同一个 HomeView 换 URL）：保留滚动位置，点分类不再弹回顶部；
 *  - 同一页只改 query：不滚。
 */
const scrollBehavior = (to, from, savedPosition) => {
  // 浏览器前进/后退：恢复到离开前的位置（首页滚到很下面再点进详情，回退时还在原处）
  if (savedPosition) return savedPosition
  if (from && (to.path === from.path || (HOME_LIKE.has(to.name) && HOME_LIKE.has(from.name)))) return false
  return { top: 0 }
}

/** SSR / 预渲染 / 自检用内存路由（可带 base 前缀）；浏览器用 history 路由 */
export function createAppRouter(history) {
  return createRouter({ history, routes, scrollBehavior })
}

// 构建期跑 node 时没有 window，不能在这里就建 history 路由
export const router =
  typeof window !== 'undefined' ? createAppRouter(createWebHistory(import.meta.env.BASE_URL)) : null

export { createMemoryHistory }
