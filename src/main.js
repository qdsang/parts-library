import { createApp, createSSRApp } from 'vue'
import App from './App.vue'
import { router } from './router.js'
import { initTheme } from './data/theme.js'
import { applySeo } from './seo-client.js'
import './style.css'

// 挂载前定好主题，避免首屏先按深色画一遍再跳成浅色
initTheme()

// 预渲染页有服务端 HTML → 用 createSSRApp 水合；草图/404 是空壳 → 直接客户端挂载，
// 不然开发模式下会报 “container is empty” 的水合告警
const container = document.getElementById('app')
const app = container && container.firstChild ? createSSRApp(App) : createApp(App)

/**
 * 兜底：数据或模板出错时把原因贴在页面上，而不是整页空白。
 * 纯静态站没有远程日志，白屏等于无法排查。
 */
app.config.errorHandler = (err) => {
  console.error(err)
  const el = document.getElementById('app')
  if (el && !el.dataset.errored) {
    el.dataset.errored = '1'
    el.innerHTML =
      '<div class="boot-err"><b>页面渲染出错</b><br>' +
      (err?.message ?? String(err)) +
      '<br><br>常见原因：part.yaml / pinmap.json 缺字段、字段类型不对，' +
      '或组件里引用了未定义的变量。改完数据重跑 npm run build。</div>'
  }
}

// 站内跳转后同步 <head>（首屏静态 head 已由构建期预渲染写好）
router.afterEach((to) => applySeo(to))

app.use(router)
// 等路由就绪再挂载：预渲染页要按首屏路由做水合，路由没定就挂会出现内容不匹配
router.isReady().then(() => app.mount(container))
