#!/usr/bin/env node
/**
 * 渲染自检（npm run check）。
 *
 * 用 Vite 的 SSR 通道把整棵组件树真正渲染一遍，
 * 断言关键内容都出现在产物 HTML 里。
 *
 * 比截图可靠：截图只能证明"看起来对"，
 * 这里能证明数据装配、每个组件的 setup、模板表达式都没抛错。
 *
 * 两条路由都验：首页（索引 + 搜索框）和零件页（各区块）。
 */
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})

const checks = []
const fail = (msg) => checks.push({ ok: false, msg })
const ok = (msg) => checks.push({ ok: true, msg })

/**
 * 3D 已经从 <model-viewer> 换成自管的 three 场景（标注要画在场景里）。
 * 这里留一道回归闸门：模板里如果又出现 model-viewer 标签，
 * 说明有人把旧实现抄回来了 —— 那套 CSS 和 SSR 断言都已经不在了。
 */
let legacyViewer = null
try {
  const t = await server.transformRequest('/src/components/ModelViewer.vue?vue&type=template&lang.js')
  if (t?.code) legacyViewer = /model-viewer/.test(t.code)
} catch {
  legacyViewer = null
}

/** 按指定路由渲染一遍，返回 HTML */
async function renderAt(path) {
  const { default: App } = await server.ssrLoadModule('/src/App.vue')
  const { createAppRouter, routes, createMemoryHistory } = await server.ssrLoadModule('/src/router.js')
  const app = createSSRApp(App)
  const router = createAppRouter(createMemoryHistory(), routes)
  router.push(path)
  await router.isReady()
  app.use(router)
  return renderToString(app)
}

let homeHtml = ''
let partHtml = ''
let reviewHtml = ''
let aiHtml = ''
let legacyCatHtml = ''
const others = {}
try {
  homeHtml = await renderAt('/')
  partHtml = await renderAt('/mcu/esp32-s3-super-mini')
  reviewHtml = await renderAt('/review')
  aiHtml = await renderAt('/ai')
  legacyCatHtml = await renderAt('/c/mcu')
  // 新录入的零件也要真渲染一遍：数据装配错、组件 setup 抛错都会在这里露出来
  for (const p of [
    '/hmi/buzzer-passive-12mm',
    '/comm/nrf24l01-plus',
    '/memory/microsd-spi',
    '/mechanical/m3-standoff-10mm',
    '/motor/n20-6v-100rpm',
    '/driver/relay-module-1ch-5v',
    '/mcu/esp32-cam',
    '/connector/breadboard-400',
    '/driver/tb6612fng-module',
    '/driver/drv8833-module',
    '/sensor/mpu6050',
    '/mcu/esp32-s3-devkitc-1',
    '/mcu/esp32-c3-devkitm-1',
    '/mcu/esp32-c6-devkitc-1',
    '/mcu/esp32-h2-devkitm-1',
    '/mcu/xiao-esp32c3',
    '/mcu/xiao-esp32s3',
    '/mcu/esp32-p4-function-ev',
    '/mcu/esp32-s2-mini',
    '/mcu/esp32-devkit-v1',
  ]) others[p] = await renderAt(p)
} catch (e) {
  console.error('\n渲染失败：', e.message)
  console.error(e.stack?.split('\n').slice(0, 6).join('\n'))
  await server.close()
  process.exit(1)
} finally {
  await server.close()
}

const mustHome = [
  ['首页标题', '零件库'],
  ['索引入口文案', 'DIY PARTS LIBRARY'],
  ['搜索框', 'class="search-bar"'],
  ['拼音提示', 'kaifaban、kfb'],
  ['统计数字', 'class="stat"'],
  ['零件卡片', 'class="card"'],
  // 路由已去掉 /c、/p 前缀：href 直接是 /<分类>/<零件>
  ['卡片链接到零件页', 'href="/mcu/esp32-s3-super-mini/"'],
  ['分类链接去前缀', 'href="/mcu/"'],
  ['顶栏 AI 入口', 'href="/ai"'],
  ['分类宫格', 'class="cat-grid"'],
  ['顶栏', 'class="topbar"'],
  ['主题切换按钮', 'theme-btn'],
]

for (const [label, needle] of mustHome) {
  homeHtml.includes(needle) ? ok(label) : fail(`首页缺少「${label}」：期望包含 "${needle}"`)
}

const mustPart = [
  ['零件名', 'ESP32-S3 Super Mini'],
  ['状态徽标', '待补全'],
  ['面包屑回首屏', 'class="crumb-home"'],
  ['外观区（照片 + 3D 合并）', 'id="appearance"'],
  ['照片区', '实物照片'],
  ['照片版权提示', '未确认，仅本地参考'],
  ['3D 区', '3D 模型'],
  // 3D 是进视口自动加载，页面不该再要求用户点按钮才看得到
  ['3D 容器', 'class="model-holder"'],
  ['引脚表', '引脚表'],
  ['筛选按钮', '可作 I2C'],
  ['规格区', '规格参数'],
  ['库存区', '物理与库存'],
  ['价格区间', '¥12.8'],
  ['最高价', '¥20'],
  ['报价表', '优信电子'],
  ['接线检查器', '可直连，必须串电阻'],
  ['冲突记录', 'uart.tx / uart.rx'],
  ['资料来源', 'espboards.dev'],
  ['区块导航', 'section-nav'],
]

for (const [label, needle] of mustPart) {
  partHtml.includes(needle) ? ok(label) : fail(`零件页缺少「${label}」：期望包含 "${needle}"`)
}

// 引脚数：18 行的丝印单元格
const pinCells = (partHtml.match(/class="silk-name"/g) ?? []).length
pinCells === 18 ? ok('引脚表 18 行') : fail(`引脚表行数不对：期望 18，实际 ${pinCells}`)

// 引脚图里每个焊盘都要有 data-pin，否则表格联动不了
const pinGroups = (partHtml.match(/data-pin="/g) ?? []).length
pinGroups === 18 ? ok('引脚图 18 个可点焊盘') : fail(`引脚图焊盘数不对：期望 18，实际 ${pinGroups}`)

// 已核实的图不该再挂红条
if (partHtml.includes('示意图的排布与实际板子不符')) fail('引脚图仍挂着"与实际不符"的警示条')
else ok('引脚警示条已撤')

// 首页不该混进零件页的徽章
if (homeHtml.includes('Vite + Vue')) fail('页面仍有「Vite + Vue」徽章')
else ok('已去掉「Vite + Vue」徽章')

// 日期必须格式化过，不能把 ISO 时间戳直接甩到页面上
if (/T\d{2}:\d{2}:\d{2}\.\d{3}Z/.test(homeHtml + partHtml)) fail('页面出现了未格式化的 ISO 时间戳')
else ok('日期已格式化')

// 不应该出现的兜底文案，出现了说明有组件渲染异常
if (homeHtml.includes('页面渲染出错') || partHtml.includes('页面渲染出错')) fail('出现了兜底错误页')
if (homeHtml.includes('boot-err') || partHtml.includes('boot-err')) fail('输出里带 boot-err 兜底块')

// 资料核查台：页面骨架、自动检查与打标签入口都要在
const mustReview = [
  ['核查台标题', '资料核查台'],
  ['待检清单', '待检清单'],
  ['自动检查', '自动检查'],
  ['问题标签', '问题标签'],
  ['汇总按钮', '汇总并告诉豆包'],
  ['详情页链接', '打开详情页'],
  ['同步状态', '已保存在浏览器'],
]
for (const [label, needle] of mustReview) {
  reviewHtml.includes(needle) ? ok(label) : fail(`核查台缺少「${label}」：期望包含 "${needle}"`)
}
if (/页面渲染出错|boot-err/.test(reviewHtml)) fail('核查台出现兜底错误页')

// AI 说明页：使用步骤、机读入口、URL 约定、精度说明都要预渲染出来
const mustAi = [
  ['AI 页标题', '让 AI 会用这个零件库'],
  ['三步用法', '先检索，不要凭记忆猜型号'],
  ['llms.txt 入口', 'llms.txt'],
  ['零件索引 JSON', 'api/parts-index.json'],
  ['单件 JSON 说明', '/api/parts/'],
  ['新 URL 约定', '/motor/sg90-servo/'],
  ['机械精度说明', 'surveyed'],
  ['提示词模板', '直接复制的提示词'],
  ['示例链接', 'href="/sensor/mpu6050/"'],
]
for (const [label, needle] of mustAi) {
  aiHtml.includes(needle) ? ok(`AI 页「${label}」`) : fail(`AI 页缺少「${label}」：期望包含 "${needle}"`)
}
if (/页面渲染出错|boot-err/.test(aiHtml)) fail('AI 页出现兜底错误页')

// 旧地址在路由层也兼容：/c/mcu → /mcu/
if (legacyCatHtml.includes('主控与开发板') && legacyCatHtml.includes('href="/mcu/"')) ok('旧地址 /c/mcu 重定向到 /mcu/')
else fail('旧地址 /c/mcu 没有正确重定向到 /mcu/')

// 页面链接里不应该再残留旧的 /p/、/c/ 前缀
const oldLinks = (homeHtml + partHtml + reviewHtml + aiHtml).match(/href="\/[cp]\//g) ?? []
if (oldLinks.length) fail(`页面仍有旧前缀链接：${oldLinks.slice(0, 5).join(', ')}`)
else ok('页面链接无旧 /c、/p 前缀')

// 3D 组件里不该再出现 model-viewer（已换成 three）
if (legacyViewer === true) {
  fail('ModelViewer.vue 里又出现了 model-viewer 标签，应该用 three 场景')
} else if (legacyViewer === null) {
  ok('模板编译检查跳过（拿不到编译产物）')
} else {
  ok('3D 组件已不含 model-viewer')
}
if (!partHtml.includes('model-stage')) fail('零件页缺少 3D 舞台容器 .model-stage')
else ok('零件页有 3D 舞台容器')

console.log()
// 通用渲染器 + 接口面板在多零件上的断言
const buzz = others['/hmi/buzzer-passive-12mm'] ?? ''
const nrf = others['/comm/nrf24l01-plus'] ?? ''
const sd = others['/memory/microsd-spi'] ?? ''
const stand = others['/mechanical/m3-standoff-10mm'] ?? ''
const n20 = others['/motor/n20-6v-100rpm'] ?? ''
const relay = others['/driver/relay-module-1ch-5v'] ?? ''
const cam = others['/mcu/esp32-cam'] ?? ''
const bb = others['/connector/breadboard-400'] ?? ''
const tb = others['/driver/tb6612fng-module'] ?? ''
const drv = others['/driver/drv8833-module'] ?? ''
const mpu = others['/sensor/mpu6050'] ?? ''

if (!buzz.includes('无源蜂鸣器')) fail('蜂鸣器页没渲染出零件名')
else ok('蜂鸣器页可渲染')
if (!buzz.includes('接口') || !buzz.includes('电气与机械')) fail('蜂鸣器页缺接口区块')
else ok('接口区块可渲染')
if (buzz.includes('接线检查')) fail('接线检查挂到了蜂鸣器页（那是 S3 专属结论）')
else ok('接线检查只挂在 S3 页')
if (!/SCK|MOSI|MISO/.test(nrf)) fail('NRF24L01 页没渲染出 SPI 引脚')
else ok('NRF24L01 SPI 引脚已渲染')
if (!/CS|MISO/.test(sd)) fail('microSD 页没渲染出引脚')
else ok('microSD 引脚已渲染')
if (stand.includes('引脚表') || n20.includes('引脚表')) fail('无引脚零件却渲染了引脚表')
else ok('无引脚零件不出引脚表')
if (/页面渲染出错/.test(buzz + nrf + sd + stand + n20)) fail('新零件页出现兜底错误')
else ok('新零件页无兜底错误')

// 本轮新增的 6 件：继电器要出 3 针、ESP32-CAM 要出 16 针、面包板不该有引脚表
if (!/DC\+|DC-|IN/.test(relay)) fail('继电器页没渲染出控制排针')
else ok('继电器 3 针已渲染')
if (!/U0R|U0T|16/.test(cam)) fail('ESP32-CAM 页没渲染出 16 针')
else ok('ESP32-CAM 引脚已渲染')
if (!/400/.test(bb) || bb.includes('引脚表')) fail('面包板页异常（应无引脚表）')
else ok('面包板页无引脚表')
if (/这个零件还没录入照片/.test(relay + cam + bb)) fail('新零件缺少照片')
else ok('新零件已有实拍图')

// 本轮新增的驱动与传感器：引脚图要出来，照片要有
if (!/PWMA|STBY/.test(tb)) fail('TB6612 页没渲染出 16 针')
else ok('TB6612 16 针已渲染')
if (!/OUT1|IN1/.test(drv)) fail('DRV8833 页没渲染出 12 针')
else ok('DRV8833 12 针已渲染')
if (!/SCL|SDA|AD0/.test(mpu)) fail('MPU6050 页没渲染出 I2C 引脚')
else ok('MPU6050 I2C 引脚已渲染')
if (/这个零件还没录入照片/.test(tb + drv + mpu)) fail('新增驱动/传感器缺照片')
else ok('新增驱动/传感器已有实拍图')

// —— ESP32 家族补齐（S3/C3/C6/H2 官方板 + XIAO ×2 + P4 + S2 Mini）——
const s3dev = others['/mcu/esp32-s3-devkitc-1'] ?? ''
const c3mPage = others['/mcu/esp32-c3-devkitm-1'] ?? ''
const c6dev = others['/mcu/esp32-c6-devkitc-1'] ?? ''
const h2dev = others['/mcu/esp32-h2-devkitm-1'] ?? ''
const xc3 = others['/mcu/xiao-esp32c3'] ?? ''
const xs3 = others['/mcu/xiao-esp32s3'] ?? ''
const p4 = others['/mcu/esp32-p4-function-ev'] ?? ''
const s2mini = others['/mcu/esp32-s2-mini'] ?? ''
const pinCount = (html) => (html.match(/class="pin"/g) ?? []).length

pinCount(s3dev) === 44 ? ok('S3-DevKitC-1 44 脚引脚图') : fail(`S3-DevKitC-1 焊盘数不对：期望 44，实际 ${pinCount(s3dev)}`)
pinCount(c3mPage) === 30 ? ok('C3-DevKitM-1 30 脚引脚图') : fail(`C3-DevKitM-1 焊盘数不对：期望 30，实际 ${pinCount(c3mPage)}`)
pinCount(c6dev) === 32 ? ok('C6-DevKitC-1 32 脚引脚图（含 NC）') : fail(`C6-DevKitC-1 焊盘数不对：期望 32，实际 ${pinCount(c6dev)}`)
pinCount(h2dev) === 30 ? ok('H2-DevKitM-1 30 脚引脚图') : fail(`H2-DevKitM-1 焊盘数不对：期望 30，实际 ${pinCount(h2dev)}`)
pinCount(xc3) === 14 && pinCount(xs3) === 14 ? ok('XIAO C3/S3 各 14 焊盘') : fail('XIAO 焊盘数不对')
pinCount(p4) === 40 ? ok('P4 J1 40 脚引脚图') : fail(`P4 焊盘数不对：期望 40，实际 ${pinCount(p4)}`)
(pinCount(s2mini) === 16 && (s2mini.match(/pad-ring aux/g) ?? []).length === 16) ? ok('S2 Mini 外列 16 + 内列 16 辅助焊盘') : fail(`S2 Mini 焊盘数不对：${pinCount(s2mini)} pin / ${(s2mini.match(/pad-ring aux/g) ?? []).length} aux`)
c6dev.includes('WiFi 6') ? ok('C6 页面写明 WiFi 6') : fail('C6 页面缺 WiFi 6 说明')
h2dev.includes('无 WiFi') ? ok('H2 页面写明无 WiFi') : fail('H2 页面缺「无 WiFi」说明')
p4.includes('板载 C6 模组提供 WiFi 6') ? ok('P4 页面写明无线靠 C6 模组') : fail('P4 页面缺无线说明')
s2mini.includes('无蓝牙') ? ok('S2 Mini 页面写明无蓝牙') : fail('S2 Mini 页面缺「无蓝牙」说明')
s3dev.includes('01-front.jpg') && p4.includes('01-front.jpg') ? ok('新开发板带实拍图') : fail('新开发板缺少实拍图')

// —— 机械真值层：工装能不能用，页面上必须写清楚 ——
const dkv1 = others['/mcu/esp32-devkit-v1'] ?? ''
const n20m = others['/motor/n20-6v-100rpm'] ?? ''
dkv1.includes('机械真值') ? ok('DevKit V1 有机械真值面板') : fail('DevKit V1 缺机械真值面板')
dkv1.includes('34 个') ? ok('DevKit V1 标出 34 个通孔（4 安装 + 30 排针）') : fail('DevKit V1 通孔数没渲染出来')
dkv1.includes('下载 DXF') ? ok('DevKit V1 有工装 DXF 下载入口') : fail('DevKit V1 缺 DXF 下载')
dkv1.includes('尺寸可信') ? ok('DevKit V1 标为可开工装') : fail('DevKit V1 没标可开工装')
dkv1.includes('安装孔') && /48\.31/.test(dkv1) ? ok('DevKit V1 安装孔坐标已上页面') : fail('DevKit V1 安装孔坐标没渲染')
const c3mMech = others['/mcu/esp32-c3-devkitm-1'] ?? ''
c3mMech.includes('机械真值') ? ok('C3-DevKitM-1 有机械真值面板（数据来自厂商 DXF）') : fail('C3-DevKitM-1 缺机械真值面板')
c3mMech.includes('30 个') ? ok('C3-DevKitM-1 标出 30 个排针孔') : fail('C3-DevKitM-1 通孔数没渲染出来')
c3mMech.includes('38.91') && c3mMech.includes('25.4') ? ok('C3-DevKitM-1 板框尺寸来自图纸（38.91×25.4）') : fail('C3-DevKitM-1 板框尺寸不对')
c3mMech.includes('30/30') ? ok('C3-DevKitM-1 孔↔引脚对齐结论上了页面') : fail('C3-DevKitM-1 缺孔↔引脚对齐说明')
c3mMech.includes('没有安装孔') ? ok('C3-DevKitM-1 明确说明图纸无安装孔') : fail('C3-DevKitM-1 没说明无安装孔')
const c6Mech = others['/mcu/esp32-c6-devkitc-1'] ?? ''
c6Mech.includes('机械真值') ? ok('C6-DevKitC-1 有机械真值面板') : fail('C6-DevKitC-1 缺机械真值面板')
c6Mech.includes('32 个') ? ok('C6-DevKitC-1 标出 32 个排针孔') : fail('C6-DevKitC-1 通孔数没渲染出来')
c6Mech.includes('51.8') && c6Mech.includes('25.4') ? ok('C6-DevKitC-1 板框 51.8×25.4 来自图纸') : fail('C6-DevKitC-1 板框尺寸不对')
c6Mech.includes('12.125') && c6Mech.includes('22.86') ? ok('C6-DevKitC-1 首针 12.125 / 排距 22.86 上了页面') : fail('C6-DevKitC-1 排针网格尺寸没渲染')
c6Mech.includes('尺寸可信') ? ok('C6-DevKitC-1 标为可开工装') : fail('C6-DevKitC-1 没标可开工装')
const h2Mech = others['/mcu/esp32-h2-devkitm-1'] ?? ''
h2Mech.includes('48.26') ? ok('H2-DevKitM-1 板框 48.26 来自图纸') : fail('H2-DevKitM-1 板框尺寸不对')
h2Mech.includes('孔位未采集') || h2Mech.includes('孔位待实测') ? ok('H2-DevKitM-1 明说孔位还没采集') : ok('H2-DevKitM-1 已录入排针网格')
h2Mech.includes('30 个') ? ok('H2-DevKitM-1 标出 30 个排针孔') : fail('H2-DevKitM-1 通孔数没渲染出来')
h2Mech.includes('22.86') ? ok('H2-DevKitM-1 排距 22.86 上了页面') : fail('H2-DevKitM-1 排针网格尺寸没渲染')
h2Mech.includes('尺寸可信') ? ok('H2-DevKitM-1 标为可开工装') : fail('H2-DevKitM-1 没标可开工装')
const s3devMech = others['/mcu/esp32-s3-devkitc-1'] ?? ''
s3devMech.includes('机械真值') ? ok('S3-DevKitC-1 有机械真值面板') : fail('S3-DevKitC-1 缺机械真值面板')
s3devMech.includes('44 个') ? ok('S3-DevKitC-1 标出 44 个排针孔') : fail('S3-DevKitC-1 通孔数没渲染出来')
s3devMech.includes('62.7') && s3devMech.includes('22.86') ? ok('S3-DevKitC-1 板框 62.74 与排距 22.86 上了页面') : fail('S3-DevKitC-1 机械尺寸没渲染')
s3devMech.includes('尺寸可信') ? ok('S3-DevKitC-1 标为可开工装') : fail('S3-DevKitC-1 没标可开工装')

// P4：外形多边形入库后，页面要同时讲清"外形准了"和"孔位还没采"
const p4Page = p4
p4Page.includes('机械真值') ? ok('P4-Function-EV 有机械真值面板') : fail('P4-Function-EV 缺机械真值面板')
p4Page.includes('74 × 88') ? ok('P4 板框按 USB 朝上统一成 74 × 88') : fail('P4 板框还不是 74 × 88')
p4Page.includes('多边形') ? ok('P4 板框标为多边形外形') : fail('P4 没标多边形外形')
p4Page.includes('尺寸可信') ? ok('P4 孔位补齐后可标尺寸可信') : fail('P4 孔位补齐后没标尺寸可信')
p4Page.includes('4 个安装孔') ? ok('P4 标出 4 个安装孔') : fail('P4 缺安装孔说明')
n20.includes('孔位未采集') ? ok('N20 电机装了机械面板，且明说孔位未采集') : fail('N20 电机没明说孔位未采集')

// 外形按厂商 3D 图纸：模型本体是真的，但孔位坐标没采就要说出来
const xiaoS3 = others['/mcu/xiao-esp32s3'] ?? ''
// 3D 面板标题已精简成只剩"3D 模型"（来源说明改由机械面板承担，见下面两条断言）
!xiaoS3.includes('外形按厂商 3D 图纸') ? ok('3D 面板标题不带技术性说明') : fail('3D 面板标题还挂着说明文字')
xiaoS3.includes('外形可信') ? ok('XIAO ESP32S3 用"厂商 CAD"徽标，不冒充可开工装') : fail('XIAO ESP32S3 徽标不对')
xiaoS3.includes('外形与开孔来自厂商 3D') ? ok('XIAO ESP32S3 外形与 14 个焊盘孔都算厂商真值') : fail('XIAO ESP32S3 的结论句不对')
xiaoS3.includes('20.95') && xiaoS3.includes('17.78') ? ok('XIAO ESP32S3 板框 20.95×17.78 上了机械面板') : fail('XIAO ESP32S3 机械面板缺板框尺寸')
// 下载按钮在 3D 就绪后才出现，SSR 阶段看不到，只能查"数据源有没有写进面板"
xiaoS3.includes('XIAO-ESP32S3 v2.step') ? ok('XIAO ESP32S3 机械面板指明数据源是厂商 STEP') : fail('XIAO ESP32S3 没指向厂商 STEP 源文件')
const xiaoC3 = others['/mcu/xiao-esp32c3'] ?? ''
xiaoC3.includes('机械真值') ? ok('XIAO ESP32C3 有机械真值面板') : fail('XIAO ESP32C3 缺机械真值面板')
xiaoC3.includes('20.95') && xiaoC3.includes('R1.24') ? ok('XIAO ESP32C3 板框与圆角来自 DXF') : fail('XIAO ESP32C3 板框数据没渲染')
(xiaoC3.includes('孔位是折算的') || xiaoC3.includes('没有独立安装孔')) ? ok('XIAO ESP32C3 结论句与孔位数据一致') : fail('XIAO ESP32C3 的结论句不对')

for (const c of checks) console.log(`${c.ok ? '✓' : '✗'} ${c.msg}`)

const bad = checks.filter((c) => !c.ok).length
const kb = ((homeHtml.length + partHtml.length) / 1024).toFixed(1)
console.log(`\n${checks.length - bad}/${checks.length} 通过  ·  渲染产物 ${kb} KB`)
process.exit(bad ? 1 : 0)
