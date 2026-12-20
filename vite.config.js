import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import yaml from 'js-yaml'

/**
 * 把 .yaml 当成模块导入。
 * 零件数据只有 YAML 一份真源，构建时转成 JS 对象，
 * 不需要先跑脚本生成中间 JSON —— 少一道容易忘记重跑的工序。
 */
function yamlModule() {
  return {
    name: 'yaml-module',
    // 必须抢在 Vite 内置的静态资源处理之前，
    // 否则 .yaml 会被当成 asset 导出成 URL，拿到的是字符串而不是对象
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!/\.ya?ml$/.test(file)) return null
      const data = yaml.load(code)
      return { code: `export default ${JSON.stringify(data)}`, map: null }
    },
  }
}

/**
 * 资源根路径。
 * 预渲染后的页面在多层目录里（/p/mcu/xxx/index.html），相对路径会解析错，
 * 必须用绝对根路径：
 *   - 本机预览 / 自定义域：默认 '/'
 *   - GitHub Pages 项目页：CI 传入 BASE_PATH=/<repo>/（来自 configure-pages 的 base_path）
 */
function normalizeBase(v) {
  let s = (v || '').trim() || '/'
  if (!s.startsWith('/')) s = '/' + s
  if (!s.endsWith('/')) s += '/'
  return s
}

export default defineConfig({
  base: normalizeBase(process.env.BASE_PATH),
  plugins: [
    vue({
      template: {
        compilerOptions: {
          /**
           * 把 Web Components 排除在 Vue 的组件解析之外。
           *
           * 不配这个会踩到一个很隐蔽的坑：SFC 默认用文件名当组件名，
           * ModelViewer.vue 里的 <model-viewer> 会被解析成 ModelViewer 自己，
           * 于是点击后递归渲染自身，页面上出现"按钮里套按钮"，无限套娃。
           * 声明成自定义元素后，它永远是浏览器原生标签，由 <script type="module"> 升级。
           */
          isCustomElement: (tag) => tag.startsWith('model-'),
          /**
           * 保留模板里的 HTML 注释。
           *
           * 预渲染的 SSR 走 Vite 开发通道，开发版编译器默认保留注释；
           * 客户端生产构建默认把注释删掉 —— 两边节点数对不上，
           * 水合就会错位（首页曾出现整块内容被塞进顶栏）。
           * 显式打开后 SSR 和客户端编出的 vnode 结构一致。
           */
          comments: true,
        },
      },
    }),
    yamlModule(),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    // 预渲染要把 SSR 输出里的源路径（/parts/.../photos/xx.jpg 等）换成构建后的带 hash 资源名
    manifest: true,
  },
})
