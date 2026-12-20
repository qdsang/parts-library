<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch, nextTick, toRaw } from 'vue'
import { RouterLink } from 'vue-router'
import { parts } from '../data/index.js'
import {
  baseCardSize,
  fitCardSize,
  layoutType,
  CARD_LONG,
  pinLayout,
  pinWorld,
  pinColor,
  defaultHandles,
  detectConflicts,
  bounds,
  PIN_R,
} from '../sketch/model.js'
import { TEMPLATES } from '../sketch/templates.js'
import { routeAll, toPath, quickPath, pathHitsRect } from '../sketch/route.js'
import { planWiring, kindLabel } from '../sketch/wiring.js'

/**
 * 连线草图。
 *
 * 零件从库里挑，卡片用实物照，引脚点来自 pinmap；线默认是自动正交走线
 * （绕开卡片、走通道、拐角圆角），需要微调时可以单根转成手动贝塞尔。
 * 冲突只判"电源对地"和"两个电源电压不一致"这两种有明确依据的，其它不猜。
 */

const byDir = Object.fromEntries(parts.map((p) => [p.dir, p]))
const CATS = [...new Set(parts.map((p) => p.category))]

/* ---------------- 状态 ---------------- */

const instances = ref([])
const wires = ref([])
const view = reactive({ x: 0, y: 0, k: 1 })
const selection = ref(null) // { type: 'wire' | 'inst', id }
const drag = ref(null) // { mode, ... }
const preview = ref(null) // 拉线中的临时线
const menu = ref(null) // 右键菜单 { x, y, type: 'wire' | 'inst' | 'canvas', id? }
const showPinNames = ref(true)
const showTitles = ref(true)

/**
 * 卡片底图：三种画法随时可切。
 * 实拍最有说服力但看不出脚序；引脚图（board.svg）脚位和丝印一一对应；
 * 3D 用零件 GLB 现渲成缩略图，看立体外形和器件高低 —— 引脚点位仍按物理尺寸排，几何不动。
 */
const BKGS = [
  { id: 'board', label: '引脚图' },
  { id: 'photo', label: '实拍' },
  { id: '3d', label: '3D' },
]
const normBkg = (v) => (v === 'photo' || v === '3d' || v === 'board' ? v : 'board')
// v2：默认改为统一引脚示意图，避免旧 key 里的 'photo' 继续覆盖新默认
const bkg = ref(normBkg(localStorage.getItem('pl-sketch-bkg-v2') || 'board'))
// 3D 卡片底图：按零件目录缓存离屏渲染出的 dataURL
const thumbs3d = reactive({})
const pending3d = new Set()

/* 自动接线方案面板；null 表示关闭 */
const autoPlan = ref(null)
const autoSel = ref([])
const tplNoteOpen = ref(true)
const canAutoWire = computed(
  () => instances.value.length > 1 && instances.value.some((it) => byDir[it.dir]?.category === 'mcu')
)

const svgEl = ref(null)
const wrapEl = ref(null)
const q = ref('')
const cat = ref('')
const sketches = ref([])
const currentId = ref('')
const savedAt = ref('')

const LS_KEY = 'pl-sketches-v1'

const current = computed(() => sketches.value.find((s) => s.id === currentId.value) ?? null)

/* ---------------- 撤销 / 重做 ---------------- */

const MAX_HIST = 30
const hist = reactive({ undo: [], redo: [] })

/** 只存布局与连线（不含视图），坐标取整、线型 manual 标志一并保留 */
function editSnap() {
  return JSON.stringify({
    parts: instances.value.map((i) => ({ uid: i.uid, dir: i.dir, x: Math.round(i.x), y: Math.round(i.y) })),
    wires: wires.value.map((w) => ({
      id: w.id,
      from: { uid: w.from.uid, pin: w.from.pin },
      to: { uid: w.to.uid, pin: w.to.pin },
      c1: { dx: Math.round(w.c1.dx), dy: Math.round(w.c1.dy) },
      c2: { dx: Math.round(w.c2.dx), dy: Math.round(w.c2.dy) },
      manual: !!w.manual,
    })),
  })
}

/** 把操作前的 editSnap() 压进撤销栈（有的调用在改动前、有的在改动后，不能和当前状态比） */
function pushUndo(before) {
  if (!before) return
  if (hist.undo[hist.undo.length - 1] === before) return
  hist.undo.push(before)
  if (hist.undo.length > MAX_HIST) hist.undo.shift()
  hist.redo.length = 0
}

function resetHist() {
  hist.undo.length = 0
  hist.redo.length = 0
}

function applySnap(s) {
  const o = JSON.parse(s)
  instances.value = o.parts.map((p) => ({ ...p }))
  wires.value = o.wires.map((w) => ({ ...w, from: { ...w.from }, to: { ...w.to }, c1: { ...w.c1 }, c2: { ...w.c2 } }))
  selection.value = null
  menu.value = null
  scheduleSave()
  scheduleRoute(0)
}

function doUndo() {
  const s = hist.undo.pop()
  if (!s) return
  hist.redo.push(editSnap())
  applySnap(s)
}

function doRedo() {
  const s = hist.redo.pop()
  if (!s) return
  hist.undo.push(editSnap())
  applySnap(s)
}

/* ---------------- 草图存取 ---------------- */

function snapshot() {
  return {
    parts: instances.value.map((i) => ({ uid: i.uid, dir: i.dir, x: Math.round(i.x), y: Math.round(i.y) })),
    wires: wires.value.map((w) => ({
      id: w.id,
      from: { uid: w.from.uid, pin: w.from.pin },
      to: { uid: w.to.uid, pin: w.to.pin },
      c1: { dx: Math.round(w.c1.dx), dy: Math.round(w.c1.dy) },
      c2: { dx: Math.round(w.c2.dx), dy: Math.round(w.c2.dy) },
      // 之前漏了 manual：手动微调过的线刷新后会被悄悄改回自动走线
      manual: !!w.manual,
    })),
    view: { x: Math.round(view.x), y: Math.round(view.y), k: Number(view.k.toFixed(2)) },
  }
}

function loadSketch(sk) {
  if (!sk) return
  instances.value = sk.data.parts.map((p) => ({ ...p }))
  wires.value = sk.data.wires.map((w) => ({ ...w, c1: { ...w.c1 }, c2: { ...w.c2 } }))
  Object.assign(view, sk.data.view ?? { x: 0, y: 0, k: 1 })
  selection.value = null
  menu.value = null
  resetHist()
}

function persist() {
  if (!current.value) return
  current.value.data = snapshot()
  current.value.updated = Date.now()
  localStorage.setItem(LS_KEY, JSON.stringify(sketches.value))
  savedAt.value = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

let saveTimer = null
function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 500)
}

function newSketch(name) {
  const sk = {
    id: `sk-${Date.now().toString(36)}`,
    name: name || `草图 ${sketches.value.length + 1}`,
    updated: Date.now(),
    data: { parts: [], wires: [], view: { x: 0, y: 0, k: 1 } },
  }
  sketches.value.push(sk)
  currentId.value = sk.id
  loadSketch(sk)
  persist()
}

/**
 * 载入示例工程：开一份新草图，把零件和线一次摆好。
 * 同一零件可能放两件（两路循迹探头），所以 uid 按出现次数排队，
 * 线里第五、第六个数分别是"目标/起始零件是第几件"，默认第一件。
 */
function loadTemplate(id) {
  const t = TEMPLATES.find((x) => x.id === id)
  if (!t) return
  newSketch(`示例 · ${t.name}`)
  if (current.value) {
    current.value.tplNote = t.note
    tplNoteOpen.value = true
  }

  const uids = {}
  instances.value = t.parts.map((p) => {
    const uid = `t${Object.keys(uids).length}${Math.random().toString(36).slice(2, 6)}`
    ;(uids[p.dir] ??= []).push(uid)
    return { uid, dir: p.dir, x: p.x, y: p.y }
  })

  wires.value = t.wires
    .map(([fd, fp, td, tp, ci = 0, fi = 0, c], i) => {
      const from = { uid: uids[fd]?.[fi], pin: fp }
      const to = { uid: uids[td]?.[ci], pin: tp }
      const a = resolveEnd(from)
      const b = resolveEnd(to)
      if (!a || !b) return null
      // 模板给了控制柄就照给的走，没给就按端点法线自动伸
      const h = Array.isArray(c)
        ? { c1: { x: a.pos.x + c[0], y: a.pos.y + c[1] }, c2: { x: b.pos.x + c[2], y: b.pos.y + c[3] } }
        : defaultHandles(a.pos, b.pos)
      return {
        id: `tw${i}`,
        from,
        to,
        c1: { dx: Math.round(h.c1.x - a.pos.x), dy: Math.round(h.c1.y - a.pos.y) },
        c2: { dx: Math.round(h.c2.x - b.pos.x), dy: Math.round(h.c2.y - b.pos.y) },
      }
    })
    .filter(Boolean)

  Object.assign(view, t.view ?? { x: 0, y: 0, k: 1 })
  selection.value = null
  persist()
  // 模板自带视图，但窗口尺寸不一定对得上，落定后按实际画面再收一次
  nextTick(() => {
    fitView()
    // 首屏就排好，别让用户先看到一版临时直连再"变一次"
    runRoute()
  })
}

function onPickTemplate(e) {
  const id = e.target.value
  e.target.value = ''
  if (id) loadTemplate(id)
}

/** 底图模式是个人偏好，跟草图分开存，换草图不用重选 */
function setBkg(id) {
  bkg.value = id
  localStorage.setItem('pl-sketch-bkg-v2', id)
}

/* ---------------- 自动接线（方案确认后写入 wires） ---------------- */

function openAutoWire() {
  const res = planWiring({
    instances: instances.value,
    partsByDir: byDir,
    pinsOf,
    wires: wires.value,
  })
  autoPlan.value = res
  autoSel.value = res.proposals.map((p) => p.key)
}

function toggleAuto(key) {
  const i = autoSel.value.indexOf(key)
  if (i >= 0) autoSel.value.splice(i, 1)
  else autoSel.value.push(key)
}

function selectAllAuto(on) {
  if (!autoPlan.value) return
  autoSel.value = on ? autoPlan.value.proposals.map((p) => p.key) : []
}

function applyAutoWiring() {
  const plan = autoPlan.value
  if (!plan) return
  const chosen = new Set(autoSel.value)
  const list = plan.proposals.filter((p) => chosen.has(p.key))
  if (!list.length) {
    autoPlan.value = null
    return
  }
  const before = editSnap()
  let added = 0
  list.forEach((p, i) => {
    const dup = wires.value.some(
      (w) =>
        (w.from.uid === p.from.uid && w.from.pin === p.from.pin && w.to.uid === p.to.uid && w.to.pin === p.to.pin) ||
        (w.to.uid === p.from.uid && w.to.pin === p.from.pin && w.from.uid === p.to.uid && w.from.pin === p.to.pin)
    )
    if (dup) return
    const a = resolveEnd(p.from)
    const b = resolveEnd(p.to)
    if (!a || !b) return
    const h = defaultHandles(a.pos, b.pos)
    wires.value.push({
      id: `w${Date.now().toString(36)}_${i}`,
      from: { uid: p.from.uid, pin: p.from.pin },
      to: { uid: p.to.uid, pin: p.to.pin },
      c1: { dx: Math.round(h.c1.x - a.pos.x), dy: Math.round(h.c1.y - a.pos.y) },
      c2: { dx: Math.round(h.c2.x - b.pos.x), dy: Math.round(h.c2.y - b.pos.y) },
    })
    added++
  })
  if (added) pushUndo(before)
  autoPlan.value = null
  selection.value = null
  if (added) {
    scheduleSave()
    scheduleRoute(0)
  }
}

function removeSketch() {
  const i = sketches.value.findIndex((s) => s.id === currentId.value)
  if (i < 0) return
  const nm = sketches.value[i].name ?? '当前草图'
  if (sketches.value.length === 1) {
    if (instances.value.length && !confirm(`清空草图「${nm}」里的所有零件和连线？`)) return
    sketches.value[0].data = { parts: [], wires: [], view: { x: 0, y: 0, k: 1 } }
    delete sketches.value[0].tplNote
    loadSketch(sketches.value[0])
    persist()
    return
  }
  if (!confirm(`删除草图「${nm}」？删除后列表里就找不回来了。`)) return
  sketches.value.splice(i, 1)
  currentId.value = sketches.value[0].id
  loadSketch(sketches.value[0])
  persist()
}

function renameSketch() {
  const name = prompt('草图名字', current.value?.name ?? '')
  if (!name) return
  current.value.name = name
  persist()
}

function pickSketch() {
  loadSketch(current.value)
  tplNoteOpen.value = true
}

/* ---------------- 零件面板 ---------------- */

const pickList = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return parts
    .filter((p) => (!cat.value || p.category === cat.value))
    .filter((p) => {
      if (!kw) return true
      const hay = `${p.name} ${p.id} ${p.category} ${(p.tags ?? []).join(' ')} ${(p.aliases ?? []).join(' ')}`.toLowerCase()
      return hay.includes(kw)
    })
    .slice(0, 60)
})

function photoOf(part) {
  const front = part?.photos?.find((p) => /front|01-/.test(p.file ?? '')) ?? part?.photos?.[0]
  return front?.url ?? ''
}

/**
 * 引脚图当底图：board.svg 是构建时按 pinmap 生成的，和详情页那张是同一份，
 * 脚位、丝印、孔位都对得上。转成 dataURL 是为了能塞进 <image>，
 * 导出时也天然是自包含的（不用再去抓外部文件）。
 *
 * 注意：board.svg 里的 .pcb 在站点里是靠深色底衬托的，没有自己的 fill；
 * 装进 <image> 的独立文档里就变成默认黑块。所以这里补一段只有草图用的配色 ——
 * 深绿板面 + 亮色丝印，和实物照的观感接近。
 */
const SKETCH_SVG_CSS = `
  .pcb{fill:#1b4634;stroke:#2a5c42;stroke-width:1}
  .pad-label{fill:#e6f0ea}
  .pad-gpio{fill:#a8c2b4}
  .note{fill:#9fb5a7}
  .silk{fill:#8fae9d}
`

const boardCache = new Map()
/**
 * board.svg → 可直接塞进 <image> 的 dataURL，顺手把画布裁到板框上。
 *
 * 原图的 viewBox 带一圈留白（详情页要放标尺和注释），照搬进来板子就只剩
 * 卡片中间一小块。这里用板框 rect（class="pcb"）当裁切依据，四周留 5%。
 */
function boardInfo(dir) {
  if (boardCache.has(dir)) return boardCache.get(dir)
  const raw = byDir[dir]?.svg ?? ''
  let info = { url: '', w: 0, h: 0 }
  if (raw) {
    const pcb = (raw.match(/<rect\b[^>]*class="pcb"[^>]*>/i) ?? [''])[0]
    const num = (n) => {
      const m = pcb.match(new RegExp(`\\b${n}="([-\\d.]+)"`))
      return m ? Number(m[1]) : NaN
    }
    const x = num('x')
    const y = num('y')
    const w = num('width')
    const h = num('height')
    const ok = [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0
    const pad = ok ? Math.max(w, h) * 0.05 : 0

    let svg = raw
    if (ok) {
      const box = `${(x - pad).toFixed(1)} ${(y - pad).toFixed(1)} ${(w + pad * 2).toFixed(1)} ${(h + pad * 2).toFixed(1)}`
      svg = svg.replace(/viewBox="[^"]*"/, `viewBox="${box}"`)
    }
    const style = `<style>${SKETCH_SVG_CSS}
</style>`
    svg = svg.includes('</style>')
      ? svg.replace('</style>', `</style>${style}`)
      : svg.replace('</svg>', `${style}</svg>`)

    info = {
      url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      w: ok ? w + pad * 2 : 1,
      h: ok ? h + pad * 2 : 1,
    }
  }
  boardCache.set(dir, info)
  return info
}

function boardUrl(dir) {
  return boardInfo(dir).url
}

/** 卡片里画什么图，取决于当前底图模式 */
function srcOf(inst) {
  if (bkg.value === 'photo') return photoOf(byDir[inst.dir])
  if (bkg.value === '3d') return thumbs3d[inst.dir] || boardUrl(inst.dir) || photoOf(byDir[inst.dir])
  return boardUrl(inst.dir) || photoOf(byDir[inst.dir])
}

/** 切到 3D 或画布上新增零件时，把还没渲染的 GLB 排队渲成卡片图 */
async function ensure3d() {
  if (bkg.value !== '3d') return
  for (const it of instances.value) {
    const p = byDir[it.dir]
    if (!p?.glbUrl || thumbs3d[it.dir] || pending3d.has(it.dir)) continue
    pending3d.add(it.dir)
    try {
      const { renderPart3d } = await import('../sketch/render3d.js')
      const url = await renderPart3d(p.glbUrl)
      if (url) thumbs3d[it.dir] = url
    } catch {
      // WebGL 不可用或 GLB 加载失败：留在引脚图底图，不挡画布
    } finally {
      pending3d.delete(it.dir)
    }
  }
}

/** 图片内边距：实拍和 3D 贴边裁好看，板框图要留一圈白，不然板框压着卡片边 */
function padOf() {
  return bkg.value === 'photo' ? 4 : bkg.value === '3d' ? 2 : 7
}

/** 屏幕中心对应的世界坐标，新零件落在那儿 */
function viewCenter() {
  const el = wrapEl.value
  if (!el) return { x: 120, y: 80 }
  const r = el.getBoundingClientRect()
  return { x: (r.width / 2 - view.x) / view.k - 84, y: (r.height / 2 - view.y) / view.k - 60 }
}

function addPart(part) {
  const c = viewCenter()
  const n = instances.value.length
  pushUndo(editSnap())
  instances.value.push({
    uid: `p${Date.now().toString(36)}${n}`,
    dir: part.dir,
    x: Math.round(c.x + (n % 4) * 26),
    y: Math.round(c.y + (n % 4) * 22),
  })
  selection.value = null
}

/* ---------------- 几何 ---------------- */

/**
 * 卡片尺寸。
 * 实拍和 3D 按零件物理尺寸的比例；引脚图按 board.svg 的板框比例（裁掉留白后的真实板面）。
 * 最后统一等比放大到引脚排得开 —— 只拉一个方向会把底图拉变形。
 */
function rawCardSize(inst, p) {
  if (bkg.value === 'photo' || bkg.value === '3d') return baseCardSize(p)
  const vb = boardInfo(inst.dir)
  if (!vb.w || !vb.h) return baseCardSize(p)
  const r = vb.w / vb.h
  return r >= 1
    ? { w: CARD_LONG, h: Math.round(CARD_LONG / r) }
    : { w: Math.round(CARD_LONG * r), h: CARD_LONG }
}

/**
 * 双列引脚默认沿板子长边排。开发板的板图是竖的（引脚左右列），
 * 但实拍卡按物理尺寸是横的 —— 这时把引脚转成上下两排，和实拍方向一致，也不会挤在一起。
 */
function pinOrient(inst, raw) {
  const p = byDir[inst.dir]
  if (!p || (bkg.value !== 'photo' && bkg.value !== '3d') || layoutType(p) !== 'dual' || raw.w <= raw.h) return undefined
  const vb = boardInfo(inst.dir)
  return vb.w && vb.h && vb.h > vb.w ? 'horizontal' : undefined
}

function sizeOf(inst) {
  const p = byDir[inst.dir]
  if (!p) return { w: 100, h: 60 }
  const raw = rawCardSize(inst, p)
  return fitCardSize(p, raw.w, raw.h, pinOrient(inst, raw))
}

const pinCache = new Map()
function pinsOf(inst) {
  const p = byDir[inst.dir]
  if (!p) return []
  const raw = rawCardSize(inst, p)
  const orient = pinOrient(inst, raw)
  const s = fitCardSize(p, raw.w, raw.h, orient)
  const k = `${inst.dir}|${s.w}x${s.h}|${orient ?? 'auto'}`
  const hit = pinCache.get(k)
  if (hit) return hit
  const out = pinLayout(p, s.w, s.h, orient)
  pinCache.set(k, out)
  return out
}

function resolveEnd(end) {
  if (!end) return null
  const inst = instances.value.find((i) => i.uid === end.uid)
  if (!inst) return null
  const part = byDir[inst.dir]
  const pl = pinsOf(inst)
  const hit = pl[end.pin]
  if (!hit) return null
  return {
    inst,
    part,
    pin: hit.pin,
    pos: { x: inst.x + hit.x, y: inst.y + hit.y, nx: hit.nx, ny: hit.ny },
  }
}

function endsOf(w) {
  const a = resolveEnd(w.from)
  const b = resolveEnd(w.to)
  if (!a || !b) return null
  const c1 = { x: a.pos.x + w.c1.dx, y: a.pos.y + w.c1.dy }
  const c2 = { x: b.pos.x + w.c2.dx, y: b.pos.y + w.c2.dy }
  return { a, b, c1, c2 }
}

/**
 * 自动布线结果按需重算。
 * 只在"布局真的动了"之后算（routeTick），拖动过程中用 quickPath 顶着，
 * 否则每帧都跑一遍 A* 会把拖拽拖成幻灯片。
 */
const routeTick = ref(0)

/**
 * 布线用的布局快照。
 * 关键：不能让它直接依赖 instances/wires —— 读 .value 就会建依赖，
 * 拖动卡片时每帧都会触发全量 A*，页面直接卡死。
 * 所以只在真正要重排时（松手、增删、换底图）拷一份快照，平时不碰。
 */
const routeSnap = ref({ insts: [], wires: [] })

const routes = computed(() => {
  routeTick.value
  const insts = routeSnap.value.insts
  const wl = routeSnap.value.wires
  const cards = insts.map((it) => {
    const s = sizeOf(it)
    return { x: it.x, y: it.y, w: s.w, h: s.h }
  })
  const items = []
  for (const w of wl) {
    const a = resolveEndRaw(w.from, insts)
    const b = resolveEndRaw(w.to, insts)
    if (a && b) items.push({ id: w.id, a: a.pos, b: b.pos })
  }
  try {
    return routeAll(items, cards)
  } catch {
    return new Map()
  }
})

/** computed 里不能碰 reactive 代理，另给一份只读原始数组的解析 */
function resolveEndRaw(end, insts) {
  if (!end) return null
  const inst = insts.find((i) => i.uid === end.uid)
  if (!inst) return null
  const part = byDir[inst.dir]
  const raw = part ? rawCardSize(inst, part) : null
  const orient = part ? pinOrient(inst, raw) : undefined
  const sz = part ? fitCardSize(part, raw.w, raw.h, orient) : null
  const pl = part ? pinLayout(part, sz.w, sz.h, orient) : []
  const hit = pl[end.pin]
  if (!hit) return null
  return { pos: { x: inst.x + hit.x, y: inst.y + hit.y, nx: hit.nx, ny: hit.ny } }
}

let routeTimer = 0
function scheduleRoute(delay = 90) {
  clearTimeout(routeTimer)
  // 用定时器而不是 requestIdleCallback：空闲回调在忙碌/后台标签会被无限推后，
  // 首屏就会一直停在"临时直连"的退化走线上，一交互又突然变成正式布线
  routeTimer = setTimeout(runRoute, delay)
}

function runRoute() {
    routeSnap.value = {
      insts: instances.value.map((i) => ({ uid: i.uid, dir: i.dir, x: i.x, y: i.y })),
      wires: wires.value.map((w) => ({
        id: w.id,
        manual: w.manual,
        from: { uid: w.from?.uid, pin: w.from?.pin },
        to: { uid: w.to?.uid, pin: w.to?.pin },
      })),
    }
  routeTick.value++
}

function wirePath(w) {
  const e = endsOf(w)
  if (!e) return ''
  if (w.manual) {
    return `M ${e.a.pos.x} ${e.a.pos.y} C ${e.c1.x} ${e.c1.y}, ${e.c2.x} ${e.c2.y}, ${e.b.pos.x} ${e.b.pos.y}`
  }
  // 拖动卡片时线由 paintDrag 直接改 DOM（见 beginDragPaint），这里不能再抢着画：
  // 之前只要有任何指针按下（包括平移画布）就整片换成临时直角，一按线就"变成另一个样子"
  const r = routes.value.get(w.id)
  return r?.path ?? quickPath(e.a.pos, e.b.pos)
}

/** 电源线红、地线深灰、信号线按功能色；冲突红、选中橙优先 */
function wireColor(w) {
  if (conflictMap.value.has(w.id)) return '#c0392b'
  if (selection.value?.type === 'wire' && selection.value.id === w.id) return '#ff8a3d'
  const a = resolveEnd(w.from)
  return a ? pinColor(a.pin) : '#3c4048'
}

/** 当前选中的那根线 */
const selWire = computed(() => {
  const s = selection.value
  if (s?.type !== 'wire') return null
  return wires.value.find((w) => w.id === s.id) ?? null
})

/** 单根线在"自动正交"和"手动贝塞尔"之间切换，切换时给一组不跳变的初始控制柄 */
function setWireManual(on) {
  const w = selWire.value
  if (!w) return
  if (!!w.manual === !!on) return
  pushUndo(editSnap())
  if (on && !w.manual) {
    const a = resolveEnd(w.from)
    const b = resolveEnd(w.to)
    if (a && b) {
      const h = defaultHandles(a.pos, b.pos)
      w.c1 = { dx: Math.round(h.c1.x - a.pos.x), dy: Math.round(h.c1.y - a.pos.y) }
      w.c2 = { dx: Math.round(h.c2.x - b.pos.x), dy: Math.round(h.c2.y - b.pos.y) }
    }
  }
  w.manual = !!on
  persist()
  scheduleRoute(0)
}

// 布局一动就排一次重算；连续拖动只会不断重置定时器，松手后算一次
watch(
  [
    () => instances.value.length,
    () => wires.value.length,
    () => instances.value.map((i) => `${i.uid}${Math.round(i.x)},${Math.round(i.y)}`).join(),
    () => bkg.value,
  ],
  () => scheduleRoute()
)

const conflictMap = computed(() => {
  const m = new Map()
  for (const c of detectConflicts(wires.value, resolveEnd)) m.set(c.wire, c)
  return m
})
const conflicts = computed(() => [...conflictMap.value.values()])

/** 某根线的引脚名，给底部清单和 tooltip 用 */
function wireLabel(w) {
  const a = resolveEnd(w.from)
  const b = resolveEnd(w.to)
  const nm = (x) => `${x?.part?.name ?? '?'}·${x?.pin?.silkscreen ?? x?.pin?.id ?? '?'}`
  return `${nm(a)} → ${nm(b)}`
}

/* ---------------- 交互 ---------------- */

function toWorld(ev) {
  const r = svgEl.value.getBoundingClientRect()
  return { x: (ev.clientX - r.left - view.x) / view.k, y: (ev.clientY - r.top - view.y) / view.k }
}

function onPointerDown(ev) {
  if (ev.button !== 0 && ev.pointerType === 'mouse') return
  const t = ev.target
  const pinEl = t.closest?.('[data-pin]')
  const handleEl = t.closest?.('[data-handle]')
  const instEl = t.closest?.('[data-inst]')
  const wireEl = t.closest?.('[data-wire]')

  // 引脚 → 拉线
  if (pinEl) {
    const uid = pinEl.dataset.uid
    const pin = Number(pinEl.dataset.pin)
    const inst = instances.value.find((i) => i.uid === uid)
    const p = resolveEnd({ uid, pin })
    if (inst && p) {
      drag.value = { mode: 'wire', from: { uid, pin } }
      preview.value = { from: p.pos, to: { ...p.pos } }
      selection.value = null
    }
    ev.preventDefault()
    return
  }

  // 控制柄 → 调曲率
  if (handleEl && selection.value?.type === 'wire') {
    const w = wires.value.find((x) => x.id === selection.value.id)
    if (w) {
      const which = handleEl.dataset.handle
      drag.value = { mode: 'handle', id: w.id, which, before: editSnap() }
      ev.preventDefault()
      return
    }
  }

  // 线 → 选中
  if (wireEl) {
    selection.value = { type: 'wire', id: wireEl.dataset.wire }
    ev.preventDefault()
    return
  }

  // 零件 → 拖动
  if (instEl) {
    const inst = instances.value.find((i) => i.uid === instEl.dataset.inst)
    if (inst) {
      const w = toWorld(ev)
      drag.value = {
        mode: 'move',
        uid: inst.uid,
        dx: w.x - inst.x,
        dy: w.y - inst.y,
        moved: false,
        // 稳定器锚点：上一次真正"落笔"时的指针世界坐标（见 applyMove 的防抖说明）
        pw: w,
        // 低通滤波位置、上一帧原始指针位置与连续同向计数
        fx: w.x,
        fy: w.y,
        hasF: false,
        prevW: w,
        run: 0,
        lastD: null,
        nx: inst.x,
        ny: inst.y,
        // 缓存画布矩形：拖动中每帧再问一次 getBoundingClientRect 会强制同步布局
        rect: svgEl.value.getBoundingClientRect(),
        refs: beginDragPaint(inst),
        before: editSnap(), // 拖动前的布局，松手后进撤销栈
      }
      selection.value = { type: 'inst', id: inst.uid }
      ev.preventDefault()
      return
    }
  }

  // 空白 → 平移
  drag.value = { mode: 'pan', sx: ev.clientX, sy: ev.clientY, ox: view.x, oy: view.y }
  selection.value = null
  ev.preventDefault()
}

/**
 * 拖动期间直接改 DOM，不走响应式。
 *
 * 之前每次 pointermove 都把 inst.x/y 写回去，Vue 就得重建整棵虚拟树
 * （4 张卡、15 条线、上百个引脚点），一帧十几毫秒，拖起来就是"卡"。
 * 现在拖动开始时把卡片元素、引脚点层、相连线的端点全缓存好，
 * 每帧只写属性和 path 字符串，松手才回写坐标。
 */
function beginDragPaint(inst) {
  const root = svgEl.value
  if (!root) return null
  const all = []
  const manual = []
  for (const w of wires.value) {
    const el = root.querySelector(`[data-wire="${w.id}"]`)
    if (!el) continue
    if (w.manual) {
      const a = resolveEnd(w.from)
      const b = resolveEnd(w.to)
      if (!a || !b) continue
      const mine = w.from?.uid === inst.uid || w.to?.uid === inst.uid
      if (mine) {
        manual.push({
          el,
          a: { ...a.pos },
          b: { ...b.pos },
          fromSame: w.from?.uid === inst.uid,
          toSame: w.to?.uid === inst.uid,
          c1: w.c1,
          c2: w.c2,
        })
      }
    }
    all.push({ id: w.id, el, manual: !!w.manual, d0: el.getAttribute('d') })
  }
  return {
    g: root.querySelector(`[data-inst="${inst.uid}"]`),
    dots: root.querySelector(`[data-dots="${inst.uid}"]`),
    all,
    manual,
    skip: 0, // 大图实时重排太慢时，隔几帧再排
    lastLive: null, // 上一帧的实时布线结果：没碰到卡片的线先沿用，防止线型来回跳
  }
}

/** 用当前实例坐标（可覆盖被拖那一件）跑一遍正式正交布线 */
function liveRoutesFor(uid, x, y, prev) {
  const raw = toRaw(instances.value)
  const insts = raw.map((i) => (i.uid === uid ? { uid: i.uid, dir: i.dir, x, y } : { uid: i.uid, dir: i.dir, x: i.x, y: i.y }))
  try {
    const cards = insts.map((it) => {
      const sz = sizeOf(it)
      return { x: it.x, y: it.y, w: sz.w, h: sz.h }
    })
    const items = []
    const attached = new Set()
    for (const w of toRaw(wires.value)) {
      const a = resolveEndRaw(w.from, insts)
      const b = resolveEndRaw(w.to, insts)
      if (a && b) items.push({ id: w.id, a: a.pos, b: b.pos })
      if (w.from?.uid === uid || w.to?.uid === uid) attached.add(w.id)
    }
    const out = routeAll(items, cards)
    // 稳定性：没连到被拖零件的线端点没变，只要上一帧的走线还没碰到任何卡片就沿用，
    // 不跟着 A* 的并列解来回换路（换一次整根线就跳一下，看着像在抖）
    if (prev) {
      for (const it of items) {
        if (attached.has(it.id)) continue
        const old = prev.get(it.id)
        if (!old) continue
        if (cards.some((c) => pathHitsRect(old.points, c))) continue
        out.set(it.id, old)
      }
    }
    return out
  } catch {
    return null
  }
}

/**
 * 拖动卡片时的线：
 *   - 自动线：每帧用新位置跑一遍真正的 routeAll（绕开卡片、走通道、圆角），不是临时直连
 *   - 手动线：贝塞尔控制柄相对端点，跟着平移即可
 * 只改 DOM 的 d / transform，不写响应式坐标，松手才落回数据。
 */
function paintDrag(inst, nx, ny) {
  const refs = drag.value?.refs
  if (!refs) return
  const dx = nx - inst.x
  const dy = ny - inst.y
  refs.g?.setAttribute('transform', `translate(${dx} ${dy})`)
  refs.dots?.setAttribute('transform', `translate(${dx} ${dy})`)

  let live = null
  if (refs.skip > 0) refs.skip--
  else {
    const t0 = performance.now()
    live = liveRoutesFor(inst.uid, nx, ny, refs.lastLive)
    if (live) refs.lastLive = live
    if (performance.now() - t0 > 20) refs.skip = 3 // 图特别大时降频，优先保证卡片跟手
  }
  for (const it of refs.all) {
    if (it.manual) continue
    const d2 = live?.get(it.id)?.path
    if (d2) it.el.setAttribute('d', d2)
  }
  for (const it of refs.manual) {
    const pa = { x: it.a.x + (it.fromSame ? dx : 0), y: it.a.y + (it.fromSame ? dy : 0) }
    const pb = { x: it.b.x + (it.toSame ? dx : 0), y: it.b.y + (it.toSame ? dy : 0) }
    it.el.setAttribute(
      'd',
      `M ${pa.x} ${pa.y} C ${pa.x + it.c1.dx} ${pa.y + it.c1.dy}, ${pb.x + it.c2.dx} ${pb.y + it.c2.dy}, ${pb.x} ${pb.y}`
    )
  }
}

/**
 * 拖动按帧节流。
 * 高刷鼠标一秒能报 120+ 次 pointermove，每次触发一遍 Vue 重渲染和线的重算，
 * 一帧里做两遍就是白烧一半 CPU；这里只记最新一次，交给 rAF 统一处理。
 */
let moveRaf = 0
let lastMove = null
function onPointerMove(ev) {
  if (!drag.value) return
  lastMove = ev
  if (moveRaf) return
  moveRaf = requestAnimationFrame(() => {
    moveRaf = 0
    const e = lastMove
    if (e) applyMove(e)
  })
}

function applyMove(ev) {
  const d = drag.value
  if (!d) return
  const w = d.rect
    ? { x: (ev.clientX - d.rect.left - view.x) / view.k, y: (ev.clientY - d.rect.top - view.y) / view.k }
    : toWorld(ev)

  if (d.mode === 'pan') {
    view.x = d.ox + (ev.clientX - d.sx)
    view.y = d.oy + (ev.clientY - d.sy)
    return
  }
  if (d.mode === 'move') {
    const inst = instances.value.find((i) => i.uid === d.uid)
    if (!inst) return
    // 指针稳定器：按住不动时，鼠标/触摸板会持续报小范围抖动（真机触控板常有
    // 几像素的来回漂移，且来回方向交替）。之前只做"离上次落笔超过 2px 才动"，
    // 抖动幅度一旦大于 2px 就每报一次重新锚定一次，卡片跟着噪声左右来回跳。
    // 现在按"是不是在往同一个方向连续移动"分两档：
    //   连续 3 次同向真实位移 → 认定在拖动，1:1 跟手（零延迟）；
    //   否则（噪声来回交替）→ 先过低通，滤波后越过死区才提交。
    const JITTER_DEAD = 2.5 // 屏幕 px
    const JITTER_A = 0.25 // 低通系数：越小阻尼越强
    const k = view.k
    const dwx = (w.x - d.prevW.x) * k
    const dwy = (w.y - d.prevW.y) * k
    if (Math.hypot(dwx, dwy) > 0.3) {
      if (d.lastD && dwx * d.lastD.x + dwy * d.lastD.y > 0) d.run++
      else d.run = 1
      d.lastD = { x: dwx, y: dwy }
    }
    d.prevW = w
    const tracking = d.run >= 3
    const a = tracking ? 1 : JITTER_A
    if (!d.hasF) {
      d.fx = d.pw.x
      d.fy = d.pw.y
      d.hasF = true
    }
    d.fx += (w.x - d.fx) * a
    d.fy += (w.y - d.fy) * a
    let ux
    let uy
    if (tracking) {
      ux = w.x
      uy = w.y
      d.pw = w
    } else {
      if (Math.hypot((d.fx - d.pw.x) * k, (d.fy - d.pw.y) * k) < JITTER_DEAD) return
      d.pw = { x: d.fx, y: d.fy }
      ux = d.fx
      uy = d.fy
    }
    const nx = Math.round(ux - d.dx)
    const ny = Math.round(uy - d.dy)
    if (nx === d.nx && ny === d.ny) return
    d.nx = nx
    d.ny = ny
    d.moved = true
    paintDrag(inst, d.nx, d.ny)
    return
  }
  if (d.mode === 'wire' && preview.value) {
    preview.value.to = w
    return
  }
  if (d.mode === 'handle') {
    const wire = wires.value.find((x) => x.id === d.id)
    const e = wire && endsOf(wire)
    if (!wire || !e) return
    const anchor = d.which === 'c1' ? e.a.pos : e.b.pos
    if (d.which === 'c1') wire.c1 = { dx: Math.round(w.x - anchor.x), dy: Math.round(w.y - anchor.y) }
    else wire.c2 = { dx: Math.round(w.x - anchor.x), dy: Math.round(w.y - anchor.y) }
  }
}

/** 松手落点找引脚：先按 DOM 命中，冲不上就按世界坐标找最近的脚（线头、文字挡住时也能吸上） */
function pinHitAt(clientX, clientY) {
  const el = document.elementFromPoint(clientX, clientY)
  const hit = el?.closest?.('[data-pin]')
  if (hit) return { uid: hit.dataset.uid, pin: Number(hit.dataset.pin) }
  const r = svgEl.value?.getBoundingClientRect()
  if (!r) return null
  const wx = (clientX - r.left - view.x) / view.k
  const wy = (clientY - r.top - view.y) / view.k
  const lim = 24 / view.k
  let best = null
  for (const it of instances.value) {
    const list = pinsOf(it)
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      const dx = it.x + p.x + p.nx * (PIN_R + 3) - wx
      const dy = it.y + p.y + p.ny * (PIN_R + 3) - wy
      const d = Math.hypot(dx, dy)
      if (d < lim && (!best || d < best.d)) best = { uid: it.uid, pin: i, d }
    }
  }
  return best ? { uid: best.uid, pin: best.pin } : null
}

function onPointerUp(ev) {
  const d = drag.value
  if (!d) return

  if (d.mode === 'wire' && preview.value) {
    const to = pinHitAt(ev.clientX, ev.clientY)
    if (to) {
      const same = d.from.uid === to.uid && d.from.pin === to.pin
      const dup = wires.value.some(
        (w) =>
          (w.from.uid === d.from.uid && w.from.pin === d.from.pin && w.to.uid === to.uid && w.to.pin === to.pin) ||
          (w.to.uid === d.from.uid && w.to.pin === d.from.pin && w.from.uid === to.uid && w.from.pin === to.pin)
      )
      if (!same && !dup) {
        const a = resolveEnd(d.from)
        const b = resolveEnd(to)
        if (a && b) {
          const h = defaultHandles(a.pos, b.pos)
          const before = editSnap()
          wires.value.push({
            id: `w${Date.now().toString(36)}`,
            from: { ...d.from },
            to,
            c1: { dx: Math.round(h.c1.x - a.pos.x), dy: Math.round(h.c1.y - a.pos.y) },
            c2: { dx: Math.round(h.c2.x - b.pos.x), dy: Math.round(h.c2.y - b.pos.y) },
          })
          pushUndo(before)
        }
      }
    }
  }

  // 松手：把拖动期间的位移落回数据，再撤掉临时 transform 交给 Vue 重画
  if (d.mode === 'move' && d.moved) {
    const inst = instances.value.find((i) => i.uid === d.uid)
    if (inst) {
      // 拖动过程中滤波/死区会让卡片略微落后指针，松手这一刻对齐到指针实际位置
      let nx = d.nx
      let ny = d.ny
      if (d.rect && Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY)) {
        nx = Math.round((ev.clientX - d.rect.left - view.x) / view.k - d.dx)
        ny = Math.round((ev.clientY - d.rect.top - view.y) / view.k - d.dy)
      }
      if (Number.isFinite(nx)) inst.x = nx
      if (Number.isFinite(ny)) inst.y = ny
    }
    pushUndo(d.before)
  }
  if (d.mode === 'handle') pushUndo(d.before)
  // 撤掉拖动期间直接写到 DOM 上的临时变换
  const root = svgEl.value
  root?.querySelector(`[data-inst="${d.uid}"]`)?.removeAttribute('transform')
  root?.querySelector(`[data-dots="${d.uid}"]`)?.removeAttribute('transform')

  drag.value = null
  preview.value = null
  scheduleSave()
  scheduleRoute(0)
}

function onWheel(ev) {
  ev.preventDefault()
  const r = svgEl.value.getBoundingClientRect()
  const mx = ev.clientX - r.left
  const my = ev.clientY - r.top
  if (ev.ctrlKey || ev.metaKey) {
    // 触控板捏合 / ⌘+滚轮 → 以光标为中心缩放
    const k2 = Math.min(2.5, Math.max(0.3, view.k * Math.exp(-ev.deltaY * 0.01)))
    view.x = mx - ((mx - view.x) * k2) / view.k
    view.y = my - ((my - view.y) * k2) / view.k
    view.k = k2
  } else {
    // 双指滑动 → 平移，跟随手指方向
    view.x -= ev.deltaX
    view.y -= ev.deltaY
  }
}

function zoomBy(f) {
  const el = wrapEl.value
  if (!el) return
  const mx = el.clientWidth / 2
  const my = el.clientHeight / 2
  const k2 = Math.min(2.5, Math.max(0.3, view.k * f))
  view.x = mx - ((mx - view.x) * k2) / view.k
  view.y = my - ((my - view.y) * k2) / view.k
  view.k = k2
}

/**
 * 画布内容的包围盒。用 sizeOf 而不是 model 的 bounds：
 * 引脚图模式下卡片尺寸和物理比例不一样，按 cardSize 算会让 fit 和导出裁框都偏。
 */
function localBounds() {
  if (!instances.value.length) return { x: 0, y: 0, w: 800, h: 500 }
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const it of instances.value) {
    const { w, h } = sizeOf(it)
    x1 = Math.min(x1, it.x)
    y1 = Math.min(y1, it.y)
    x2 = Math.max(x2, it.x + w)
    y2 = Math.max(y2, it.y + h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

function fitView() {
  const el = wrapEl.value
  if (!el || !instances.value.length) {
    Object.assign(view, { x: 0, y: 0, k: 1 })
    return
  }
  const b = localBounds()
  const pad = 70
  const k = Math.min(
    1.6,
    Math.max(0.3, Math.min((el.clientWidth - pad * 2) / Math.max(1, b.w), (el.clientHeight - pad * 2) / Math.max(1, b.h)))
  )
  view.k = k
  view.x = (el.clientWidth - b.w * k) / 2 - b.x * k
  view.y = (el.clientHeight - b.h * k) / 2 - b.y * k
}

function cancelDrag() {
  const d = drag.value
  if (!d) return
  if (d.mode === 'move' && d.refs) {
    // 拖动期间是直接改 DOM 的：撤掉临时位移，把线的 d 也还原成拖动前
    d.refs.g?.removeAttribute('transform')
    d.refs.dots?.removeAttribute('transform')
    for (const it of d.refs.all) if (it.d0 != null) it.el.setAttribute('d', it.d0)
  } else if (d.mode === 'handle' && d.before) {
    // 控制柄是直接写数据的，按拖动前快照还原
    drag.value = null
    applySnap(d.before)
  }
  drag.value = null
  preview.value = null
}

function deleteWire(id) {
  pushUndo(editSnap())
  wires.value = wires.value.filter((w) => w.id !== id)
  if (selection.value?.type === 'wire' && selection.value.id === id) selection.value = null
  scheduleSave()
}

function deleteInst(uid) {
  pushUndo(editSnap())
  instances.value = instances.value.filter((i) => i.uid !== uid)
  wires.value = wires.value.filter((w) => w.from.uid !== uid && w.to.uid !== uid)
  if (selection.value?.type === 'inst' && selection.value.id === uid) selection.value = null
  if (selection.value?.type === 'wire' && !wires.value.some((w) => w.id === selection.value.id)) selection.value = null
  scheduleSave()
}

/* ---------------- 右键菜单 ---------------- */

function onContextMenu(ev) {
  ev.preventDefault()
  const t = ev.target
  const wireEl = t.closest?.('[data-wire]')
  const instEl = t.closest?.('[data-inst]')
  let type = 'canvas'
  let id = null
  if (wireEl) {
    type = 'wire'
    id = wireEl.dataset.wire
    selection.value = { type: 'wire', id }
  } else if (instEl) {
    type = 'inst'
    id = instEl.dataset.inst
    selection.value = { type: 'inst', id }
  }
  const r = wrapEl.value?.getBoundingClientRect()
  const mw = 168
  const mh = type === 'wire' ? 128 : type === 'inst' ? 60 : 128
  let x = r ? ev.clientX - r.left : ev.clientX
  let y = r ? ev.clientY - r.top : ev.clientY
  if (r) {
    x = Math.min(x, r.width - mw - 6)
    y = Math.min(y, r.height - mh - 6)
  }
  menu.value = { x: Math.max(6, x), y: Math.max(6, y), type, id }
}

function closeMenu() {
  if (menu.value) menu.value = null
}

function menuWireManual(on) {
  const id = menu.value?.id
  menu.value = null
  if (!id) return
  selection.value = { type: 'wire', id }
  setWireManual(on)
}

function menuDelete() {
  const m = menu.value
  menu.value = null
  if (!m?.id) return
  if (m.type === 'wire') deleteWire(m.id)
  else if (m.type === 'inst') deleteInst(m.id)
}

function menuFit() {
  menu.value = null
  fitView()
}

function onKey(ev) {
  // 搜索框、下拉框里打字时不抢键（以前在搜索框按退格会把选中的零件删掉）
  const t = ev.target
  const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
  if (ev.key === 'Escape') {
    if (autoPlan.value) {
      autoPlan.value = null
      return
    }
    if (menu.value) {
      menu.value = null
      return
    }
    cancelDrag()
    selection.value = null
    return
  }
  if (typing) return
  const mod = ev.metaKey || ev.ctrlKey
  if (mod && !ev.altKey && !ev.shiftKey && (ev.key === 'z' || ev.key === 'Z' || ev.key === 'y' || ev.key === 'Y')) {
    ev.preventDefault()
    doUndo()
    return
  }
  if (mod && !ev.altKey && (ev.key === 'z' || ev.key === 'Z')) {
    ev.preventDefault()
    doRedo()
    return
  }
  if (ev.key === 'Backspace' || ev.key === 'Delete') {
    if (selection.value?.type === 'wire') {
      deleteWire(selection.value.id)
      ev.preventDefault()
    } else if (selection.value?.type === 'inst') {
      deleteInst(selection.value.id)
      ev.preventDefault()
    }
  }
}

/* ---------------- 导出 ---------------- */

/**
 * 导出的 SVG 是独立文件，页面里的 CSS 不会跟过去。
 * 所以把用得上的规则打包成一段 style 塞进去 —— 否则矩形丢了 fill 就是黑块、
 * 路径丢了 fill:none 会变成实心黑片。
 */
const EXPORT_CSS = `
  text{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
  .card-bg{fill:#fff;stroke:#d9d6d1;stroke-width:1}
  .card-name{font-size:11px;fill:#4a4f57;pointer-events:none;paint-order:stroke;stroke:#fff;stroke-width:3.6;stroke-linejoin:round}
  .pin-name{font-size:9.5px;fill:#6b7078;paint-order:stroke;stroke:#fff;stroke-width:2.8;stroke-linejoin:round}
  .pin-stub{stroke-width:2;fill:none}
  .pin-dot{stroke:#fff;stroke-width:1.5}
  .pin-hit{fill:none;stroke:none}
  .wire{fill:none;stroke-width:2;stroke-linecap:round}
  .wire-halo{fill:none;stroke:#fff;stroke-width:5;stroke-linecap:round}
  .wire.bad{stroke-dasharray:7 4}
`

async function fileToDataUrl(url) {
  const res = await fetch(url)
  const blob = await res.blob()
  return await new Promise((ok) => {
    const fr = new FileReader()
    fr.onload = () => ok(fr.result)
    fr.readAsDataURL(blob)
  })
}

/** 把当前 SVG 拷一份：去掉交互手柄、内联图片、按内容裁框 */
async function buildExportSvg() {
  const src = svgEl.value
  const b = localBounds()
  const pad = 56
  const width = Math.round(b.w + pad * 2)
  const height = Math.round(b.h + pad * 2 + 34)

  const clone = src.cloneNode(true)
  clone.querySelectorAll('.ui-only').forEach((n) => n.remove())
  clone.querySelectorAll('[data-pin]').forEach((n) => n.removeAttribute('data-pin'))
  clone.querySelectorAll('[data-inst]').forEach((n) => n.removeAttribute('data-inst'))

  // 图片内联，否则导出的 SVG 离开站点就打不开
  const imgs = [...clone.querySelectorAll('image')]
  await Promise.all(
    imgs.map(async (img) => {
      const href = img.getAttribute('href') || img.getAttribute('xlink:href')
      if (!href || href.startsWith('data:')) return
      try {
        img.setAttribute('href', await fileToDataUrl(href))
      } catch {
        img.remove()
      }
    })
  )

  const g = clone.querySelector('g[data-world]')
  if (g) g.setAttribute('transform', `translate(${-b.x + pad} ${-b.y + pad})`)

  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`)
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
  // 背景：导出图必须白底，不然贴到深色文档里就是一堆透明块
  const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  styleEl.textContent = EXPORT_CSS
  clone.insertBefore(styleEl, clone.firstChild)

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  bg.setAttribute('x', '0')
  bg.setAttribute('y', '0')
  bg.setAttribute('width', String(width))
  bg.setAttribute('height', String(height))
  bg.setAttribute('fill', '#ffffff')
  clone.insertBefore(bg, clone.firstChild)

  const title = document.createElementNS('http://www.w3.org/2000/svg', 'text')
  title.setAttribute('x', String(pad))
  title.setAttribute('y', String(pad - 22))
  title.setAttribute('font-family', 'system-ui, sans-serif')
  title.setAttribute('font-size', '13')
  title.setAttribute('fill', '#6b7078')
  title.textContent = `${current.value?.name ?? '连线草图'} · 零件库 ${instances.value.length} 件 / ${wires.value.length} 根线`
  clone.appendChild(title)

  return { text: new XMLSerializer().serializeToString(clone), width, height }
}

function download(name, blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

async function exportSvg() {
  const { text } = await buildExportSvg()
  download(`${current.value?.name ?? 'sketch'}.svg`, new Blob([text], { type: 'image/svg+xml' }))
}

async function exportPng() {
  const { text, width, height } = await buildExportSvg()
  const scale = 2
  const img = new Image()
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
  await new Promise((ok, bad) => {
    img.onload = ok
    img.onerror = bad
    img.src = url
  })
  const cv = document.createElement('canvas')
  cv.width = width * scale
  cv.height = height * scale
  const ctx = cv.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cv.width, cv.height)
  ctx.drawImage(img, 0, 0, cv.width, cv.height)
  cv.toBlob((blob) => download(`${current.value?.name ?? 'sketch'}@2x.png`, blob), 'image/png')
}

function exportJson() {
  const payload = { version: 1, name: current.value?.name, data: snapshot() }
  download(`${current.value?.name ?? 'sketch'}.json`, new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
}

function importJson(ev) {
  const file = ev.target.files?.[0]
  if (!file) return
  const fr = new FileReader()
  fr.onload = () => {
    try {
      const o = JSON.parse(fr.result)
      const data = o.data ?? o
      newSketch(o.name ? `${o.name}（导入）` : '导入的草图')
      instances.value = (data.parts ?? []).map((p) => ({ ...p }))
      wires.value = (data.wires ?? []).map((w) => ({ ...w, c1: { ...w.c1 }, c2: { ...w.c2 } }))
      Object.assign(view, data.view ?? { x: 0, y: 0, k: 1 })
      persist()
      nextTick(() => {
        fitView()
        runRoute()
      })
    } catch (e) {
      alert('这个文件不是草图存档')
    }
  }
  fr.readAsText(file)
  ev.target.value = ''
}

/* ---------------- 生命周期 ---------------- */

onMounted(() => {
  try {
    const raw = localStorage.getItem(LS_KEY)
    const list = raw ? JSON.parse(raw) : []
    if (Array.isArray(list) && list.length) sketches.value = list
  } catch {
    sketches.value = []
  }
  if (!sketches.value.length) newSketch('第一个草图')
  else {
    currentId.value = sketches.value[0].id
    loadSketch(sketches.value[0])
  }
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', closeMenu)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  nextTick(() => {
    fitView()
    runRoute()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', closeMenu)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  clearTimeout(saveTimer)
})

watch([instances, wires, view], scheduleSave, { deep: true })
// 换底图会改卡片尺寸，线跟着动，视图要重新收一次；切到 3D 时触发缩略图渲染
watch(bkg, () => {
  nextTick(fitView)
  ensure3d()
})
// 新增零件或载入示例后，把没渲染过的 3D 卡片补上
watch(
  () => instances.value.map((i) => i.dir).join('|'),
  () => ensure3d()
)
watch(currentId, () => scheduleSave())
</script>

<template>
  <div class="sk">
    <header class="sk-bar">
      <div class="sk-bar-l">
        <RouterLink to="/" class="back">← 零件库</RouterLink>
        <select v-model="currentId" class="sk-select" @change="pickSketch">
          <option v-for="s in sketches" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
        <button class="ghost" @click="newSketch()">新建</button>
        <select class="sk-select" @change="onPickTemplate">
          <option value="">载入示例…</option>
          <option v-for="t in TEMPLATES" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
        <button class="ghost" @click="renameSketch">改名</button>
        <button class="ghost" @click="removeSketch">清空</button>
        <button class="ghost" :disabled="!hist.undo.length" title="撤销 ⌘Z" @click="doUndo">撤销</button>
        <button class="ghost" :disabled="!hist.redo.length" title="重做 ⇧⌘Z" @click="doRedo">重做</button>
      </div>
      <div class="sk-bar-r">
        <span class="sk-stat">{{ instances.length }} 件 · {{ wires.length }} 根线</span>
        <span v-if="conflicts.length" class="sk-bad">{{ conflicts.length }} 处冲突</span>
        <span v-else-if="wires.length" class="sk-ok">没有明显冲突</span>
        <div class="bkg-switch" title="卡片底图画法">
          <button v-for="b in BKGS" :key="b.id" :class="{ on: bkg === b.id }" @click="setBkg(b.id)">
            {{ b.label }}
          </button>
        </div>
        <div v-if="selWire" class="bkg-switch" title="这根线怎么走">
          <button :class="{ on: !selWire.manual }" @click="setWireManual(false)">自动走线</button>
          <button :class="{ on: !!selWire.manual }" @click="setWireManual(true)">手动微调</button>
        </div>
        <button
          class="ghost auto-wire"
          :disabled="!canAutoWire"
          :title="canAutoWire ? '按主控接口和模块引脚功能生成接线方案' : '先放入一块主控板和至少一个模块'"
          @click="openAutoWire"
        >
          自动接线
        </button>
        <button class="ghost" @click="exportPng">导出 PNG</button>
        <button class="ghost" @click="exportSvg">SVG</button>
        <button class="ghost" @click="exportJson">存草稿</button>
        <label class="ghost file">
          载入
          <input type="file" accept=".json" @change="importJson" />
        </label>
      </div>
    </header>

    <div class="sk-body">
      <aside class="sk-pick">
        <input v-model="q" class="sk-search" type="search" placeholder="搜零件名 / 型号" />
        <div class="sk-cats">
          <button :class="{ on: !cat }" @click="cat = ''">全部</button>
          <button v-for="c in CATS" :key="c" :class="{ on: cat === c }" @click="cat = c">{{ c }}</button>
        </div>
        <ul class="sk-list">
          <li v-for="p in pickList" :key="p.dir" @click="addPart(p)">
            <img v-if="photoOf(p)" :src="photoOf(p)" alt="" />
            <div>
              <b>{{ p.name }}</b>
              <em>{{ p.dimensions?.length }}×{{ p.dimensions?.width }} mm</em>
            </div>
          </li>
        </ul>
        <p class="sk-tip">点一下加到画布，拖引脚连线</p>
      </aside>

      <div ref="wrapEl" class="sk-stage">
        <div v-if="current?.tplNote && tplNoteOpen" class="sk-tpl-note">
          <div>
            <b>示例说明 · {{ (current.name || '').replace(/^示例 · /, '') }}</b>
            <span>{{ current.tplNote }}</span>
          </div>
          <button class="link" @click="tplNoteOpen = false">收起</button>
        </div>
        <svg
          ref="svgEl"
          class="sk-svg"
          :class="{ dragging: !!drag, 'dragging-card': drag?.mode === 'move' }"
          @pointerdown="onPointerDown"
          @wheel.prevent="onWheel"
          @contextmenu="onContextMenu"
        >
          <g data-world :transform="`translate(${view.x} ${view.y}) scale(${view.k})`">
            <g
              v-for="it in instances"
              :key="it.uid"
              :data-inst="it.uid"
              class="sk-card"
              :class="{ on: selection?.type === 'inst' && selection.id === it.uid }"
            >
              <!-- 3D 模式：白卡面底下垫一层柔和投影，模型浮在网格上更有体积感 -->
              <rect
                v-if="bkg === '3d'"
                :x="it.x + 5"
                :y="it.y + 7"
                :width="sizeOf(it).w"
                :height="sizeOf(it).h"
                rx="9"
                fill="#1b1f24"
                opacity="0.08"
              />
              <rect
                :width="sizeOf(it).w"
                :height="sizeOf(it).h"
                rx="8"
                :x="it.x"
                :y="it.y"
                class="card-bg"
              />
              <image
                v-if="srcOf(it)"
                :href="srcOf(it)"
                :x="it.x + padOf()"
                :y="it.y + padOf()"
                :width="sizeOf(it).w - padOf() * 2"
                :height="sizeOf(it).h - padOf() * 2"
                preserveAspectRatio="xMidYMid meet"
              />
              <g v-for="(p, i) in pinsOf(it)" :key="p.pin.id + i" class="pin-g">
                <line
                  :x1="it.x + p.x"
                  :y1="it.y + p.y"
                  :x2="it.x + p.x + p.nx * (PIN_R + 3)"
                  :y2="it.y + p.y + p.ny * (PIN_R + 3)"
                  class="pin-stub"
                  :stroke="pinColor(p.pin)"
                />
              </g>
            </g>

            <!-- 线画在卡片上层：跨过卡片时也看得见，不会被白底切断 -->
            <g>
              <!-- 先铺一层白边再画彩线：线跨过卡片照片时也能一眼看清 -->
              <path v-for="w in wires" :key="'h' + w.id" class="wire-halo" :d="wirePath(w)" />
              <path
                v-for="w in wires"
                :key="w.id"
                :data-wire="w.id"
                class="wire"
                :class="{ bad: conflictMap.has(w.id), on: selection?.type === 'wire' && selection.id === w.id }"
                :d="wirePath(w)"
                :style="{ stroke: wireColor(w) }"
              />
            </g>

            <!-- 引脚圆点必须在线之上：线束扫过去也要能点到脚 -->
            <g class="pin-dots">
              <g v-for="it in instances" :key="'pd' + it.uid" :data-dots="it.uid">
                <g
                  v-for="(p, i) in pinsOf(it)"
                  :key="p.pin.id + i"
                  :data-pin="i"
                  :data-uid="it.uid"
                  class="pin-dot-g"
                >
                  <circle
                    :cx="it.x + p.x + p.nx * (PIN_R + 3)"
                    :cy="it.y + p.y + p.ny * (PIN_R + 3)"
                    :r="PIN_R"
                    :fill="pinColor(p.pin)"
                    class="pin-dot"
                  />
                  <circle
                    :cx="it.x + p.x + p.nx * (PIN_R + 3)"
                    :cy="it.y + p.y + p.ny * (PIN_R + 3)"
                    :r="PIN_R + 5"
                    class="pin-hit"
                  />
                </g>
              </g>
            </g>

            <!-- 引脚名单独一层：线画在卡片之上，脚名还得在线之上，否则密的地方全被压住 -->
            <g v-if="showPinNames">
              <template v-for="it in instances" :key="'pn' + it.uid">
                <text
                  v-for="(p, i) in pinsOf(it)"
                  :key="p.pin.id + i"
                  :x="
                    it.x + p.x + p.nx * (PIN_R + 12) + (p.nx < 0 ? -2 : p.nx > 0 ? 2 : 0)
                  "
                  :y="
                    it.y + p.y + p.ny * (PIN_R + 12) +
                    (p.ny > 0 ? 9 : p.ny < 0 ? -2 : 3)
                  "
                  :text-anchor="p.nx < 0 ? 'end' : p.nx > 0 ? 'start' : 'middle'"
                  class="pin-name"
                >
                  {{ p.pin.silkscreen ?? p.pin.id }}
                </text>
              </template>
            </g>

            <!-- 卡片名单独一层：放卡片上方，且总在最上面，不会被别的卡片白底盖住 -->
            <text
              v-for="it in instances"
              v-show="showTitles"
              :key="'n' + it.uid"
              :x="it.x + sizeOf(it).w / 2"
              :y="it.y - 7"
              class="card-name"
              text-anchor="middle"
            >
              {{ byDir[it.dir]?.name }}
            </text>

            <!-- 拉线预览 -->
            <path
              v-if="preview"
              class="wire preview"
              :d="
                toPath([
                  preview.from,
                  { x: preview.to.x, y: preview.from.y },
                  preview.to,
                ])
              "
            />

            <!-- 选中线的两个控制柄 -->
            <g v-if="selWire?.manual && endsOf(selWire)" class="ui-only">
              <template v-for="w in [wires.find((x) => x.id === selection.id)]" :key="w.id">
                <circle
                  :data-handle="'c1'"
                  :cx="endsOf(w).c1.x"
                  :cy="endsOf(w).c1.y"
                  r="6"
                  class="handle"
                />
                <circle
                  :data-handle="'c2'"
                  :cx="endsOf(w).c2.x"
                  :cy="endsOf(w).c2.y"
                  r="6"
                  class="handle"
                />
              </template>
            </g>
          </g>
        </svg>

        <div
          v-if="menu"
          class="sk-menu"
          :style="{ left: menu.x + 'px', top: menu.y + 'px' }"
          @pointerdown.stop
          @contextmenu.prevent
        >
          <template v-if="menu.type === 'wire'">
            <button :class="{ on: !selWire?.manual }" :disabled="!selWire?.manual" @click="menuWireManual(false)">自动走线</button>
            <button :class="{ on: !!selWire?.manual }" :disabled="!!selWire?.manual" @click="menuWireManual(true)">手动微调</button>
            <hr />
            <button class="danger" @click="menuDelete">删除这根线</button>
          </template>
          <template v-else-if="menu.type === 'inst'">
            <button class="danger" @click="menuDelete">删除零件</button>
          </template>
          <template v-else>
            <button @click="menuFit">适应视图</button>
            <hr />
            <button :disabled="!hist.undo.length" @click="closeMenu(); doUndo()">撤销</button>
            <button :disabled="!hist.redo.length" @click="closeMenu(); doRedo()">重做</button>
          </template>
        </div>

        <div class="sk-zoom">
          <button @click="zoomBy(1.2)">+</button>
          <button @click="zoomBy(1 / 1.2)">−</button>
          <button @click="fitView">适应</button>
        </div>

        <div class="sk-flags">
          <label><input v-model="showPinNames" type="checkbox" /> 引脚名</label>
          <label><input v-model="showTitles" type="checkbox" /> 零件名</label>
        </div>

        <p v-if="!instances.length" class="sk-empty">
          左边挑零件放进来，然后从一个引脚拖到另一个引脚就能连线。<br />
          空白处拖动是平移，双指滑动也平移，捏合或 ⌘+滚轮缩放。
        </p>
      </div>
    </div>


    <div v-if="autoPlan" class="sk-modal" @click.self="autoPlan = null">
      <section class="sk-plan" role="dialog" aria-modal="true" aria-label="自动接线方案">
        <header class="sk-plan-head">
          <div>
            <h3>自动接线方案</h3>
            <p>按主控接口和模块引脚功能生成，勾选后应用到草稿；拿不准的脚不会自动连。</p>
          </div>
          <button class="ghost" @click="autoPlan = null">关闭</button>
        </header>

        <div class="sk-plan-body">
          <template v-if="autoPlan.proposals.length">
            <div class="sk-plan-tools">
              <span>{{ autoPlan.proposals.length }} 根建议线 · 已选 {{ autoSel.length }} 根</span>
              <span class="grow"></span>
              <button class="link" @click="selectAllAuto(true)">全选</button>
              <button class="link" @click="selectAllAuto(false)">全不选</button>
            </div>
            <ul class="sk-plan-list">
              <li v-for="p in autoPlan.proposals" :key="p.key" :class="{ off: !autoSel.includes(p.key) }">
                <label>
                  <input type="checkbox" :checked="autoSel.includes(p.key)" @change="toggleAuto(p.key)" />
                  <span class="sk-kind" :data-kind="p.kind">{{ kindLabel(p.kind) }}</span>
                  <span class="sk-conn">
                    <b>{{ p.from.label }}</b>
                    <i>→</i>
                    <b>{{ p.to.label }}</b>
                  </span>
                </label>
                <p v-if="p.note">{{ p.note }}</p>
              </li>
            </ul>
          </template>
          <p v-else class="sk-plan-empty">
            没有需要自动补的连线。确认主控和模块都已放入，或已有连线已经覆盖了这些引脚。
          </p>

          <div v-for="(w, i) in autoPlan.warnings" :key="'w' + i" class="sk-plan-warn">{{ w }}</div>

          <ul v-if="autoPlan.skipped.length" class="sk-plan-skip">
            <li v-for="(s, i) in autoPlan.skipped" :key="'s' + i"><b>{{ s.module }}</b>：{{ s.reason }}</li>
          </ul>
        </div>

        <footer class="sk-plan-foot">
          <button class="ghost" @click="autoPlan = null">取消</button>
          <button class="primary" :disabled="!autoSel.length" @click="applyAutoWiring">
            应用 {{ autoSel.length }} 根线
          </button>
        </footer>
      </section>
    </div>

    <footer v-if="conflicts.length" class="sk-conf">
      <b>冲突</b>
      <ul>
        <li v-for="c in conflicts" :key="c.wire">
          <span class="dot"></span>{{ c.text }}
          <button class="link" @click="selection = { type: 'wire', id: c.wire }">定位</button>
        </li>
      </ul>
    </footer>
    <footer v-else class="sk-foot">
      <span v-if="savedAt">已自动保存 · {{ savedAt }}</span>
      <span v-else>改动会自动存在本机浏览器里；要带走就用「存草稿」导出 .json</span>
      <span class="grow"></span>
      <span>右键零件或线：删除 / 切换走线；Delete 键也可删除</span>
    </footer>
  </div>
</template>

<style scoped>
.sk {
  /* 顶栏 52px 由 App 占着，这里只吃剩下的高度，否则整页溢出、底部被裁 */
  height: calc(100vh - 52px);
  display: flex;
  flex-direction: column;
  background: #fafaf9;
  color: #1d1f23;
  font-family: inherit;
}
.sk-bar {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  background: #fff;
  border-bottom: 1px solid #e6e4e0;
  flex-wrap: wrap;
}
.sk-bar-l,
.sk-bar-r {
  display: flex;
  align-items: center;
  gap: 8px;
}
.back {
  color: #6b7078;
  text-decoration: none;
  font-size: 13px;
}
.back:hover {
  color: #ff8a3d;
}
.sk-select {
  border: 1px solid #dcdad6;
  border-radius: 6px;
  padding: 5px 8px;
  font-size: 13px;
  background: #fff;
  max-width: 180px;
}

/* 底图切换：三段紧贴的小按钮，比下拉少一次点击 */
.bkg-switch {
  display: inline-flex;
  border: 1px solid #dcdad6;
  border-radius: 6px;
  overflow: hidden;
}
.bkg-switch button {
  border: 0;
  background: #fff;
  color: #6b7078;
  font-size: 12px;
  padding: 6px 10px;
  cursor: pointer;
}
.bkg-switch button + button {
  border-left: 1px solid #eceae6;
}
.bkg-switch button.on {
  background: #ff8a3d;
  color: #fff;
}
button.ghost,
label.ghost {
  border: 1px solid #dcdad6;
  background: #fff;
  border-radius: 6px;
  padding: 5px 10px;
  font-size: 13px;
  cursor: pointer;
  color: #2c2f33;
}
button.ghost:disabled {
  opacity: 0.42;
  cursor: default;
}
button.ghost:hover,
label.ghost:hover {
  border-color: #ff8a3d;
  color: #d9711f;
}
label.file input {
  display: none;
}
.sk-stat {
  font-size: 12px;
  color: #6b7078;
}
.sk-bad {
  font-size: 12px;
  color: #c0392b;
  background: #fdeceb;
  border-radius: 999px;
  padding: 3px 9px;
}
.sk-ok {
  font-size: 12px;
  color: #2f8f5b;
  background: #eaf6ef;
  border-radius: 999px;
  padding: 3px 9px;
}
.sk-body {
  flex: 1;
  display: flex;
  min-height: 0;
}
.sk-pick {
  width: 232px;
  border-right: 1px solid #e6e4e0;
  background: #fff;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.sk-search {
  margin: 10px;
  padding: 7px 9px;
  border: 1px solid #dcdad6;
  border-radius: 6px;
  font-size: 13px;
}
.sk-cats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 0 10px 8px;
}
.sk-cats button {
  border: 1px solid #e2e0dc;
  background: #fbfaf9;
  border-radius: 999px;
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
  color: #4a4f57;
}
.sk-cats button.on {
  border-color: #ff8a3d;
  color: #d9711f;
  background: #fff5ee;
}
.sk-list {
  list-style: none;
  margin: 0;
  padding: 0 8px 8px;
  overflow: auto;
  flex: 1;
}
.sk-list li {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px;
  border-radius: 6px;
  cursor: pointer;
  line-height: 1.35;
}
.sk-list li:hover {
  background: #fff5ee;
}
.sk-list img {
  width: 34px;
  height: 34px;
  object-fit: contain;
  background: #f4f3f1;
  border-radius: 4px;
  flex: none;
}
.sk-list b {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
}
.sk-list em {
  font-style: normal;
  font-size: 11px;
  color: #8b8f96;
}
.sk-tip {
  margin: 0;
  padding: 8px 12px 12px;
  font-size: 11px;
  color: #9a9ea5;
  border-top: 1px solid #f0eeeb;
}
.sk-stage {
  flex: 1;
  position: relative;
  overflow: hidden;
  background-color: #fbfaf8;
  background-image: radial-gradient(#e4e1dc 1px, transparent 1px);
  background-size: 22px 22px;
}
.sk-svg {
  width: 100%;
  height: 100%;
  display: block;
  touch-action: none;
  cursor: grab;
}
.card-bg {
  fill: #fff;
  stroke: #dcdad6;
  stroke-width: 1;
}
.sk-card.on .card-bg {
  stroke: #ff8a3d;
  stroke-width: 2;
}
.card-name {
  font-size: 11px;
  fill: #4a4f57;
  pointer-events: none;
  user-select: none;
  paint-order: stroke;
  stroke: #fff;
  stroke-width: 3.6;
  stroke-linejoin: round;
  pointer-events: none;
  user-select: none;
}
.pin-stub {
  stroke-width: 2;
}
.pin-dot {
  stroke: #fff;
  stroke-width: 1.5;
  cursor: crosshair;
}
.pin-dot-g {
  cursor: crosshair;
}
.pin-hit {
  fill: transparent;
}
/* 只有拖卡片才需要减负；平移画布时文字和描边都该保持原样 */
.sk-svg.dragging-card .pin-name,
.sk-svg.dragging-card .card-name {
  display: none;
}
.sk-svg.dragging-card .wire-halo {
  display: none;
}
/* 拖动时只藏"独立图层"的文字和描边，卡片内的东西整体跟着走 */
/* 只在拖卡片时藏圆点：拉线时要靠它命中目标引脚 */
.sk-svg.dragging-card .pin-dots {
  visibility: hidden;
}
.pin-name {
  font-size: 9.5px;
  fill: #6b7078;
  pointer-events: none;
  user-select: none;
  paint-order: stroke;
  stroke: #fff;
  stroke-width: 2.8;
  stroke-linejoin: round;
}
.wire-halo {
  fill: none;
  stroke: #fff;
  stroke-width: 5;
  stroke-linecap: round;
  pointer-events: none;
}
.wire {
  fill: none;
  stroke: #3c4048;
  stroke-width: 2.2;
  stroke-linecap: round;
  cursor: pointer;
}
.wire.on {
  stroke: #ff8a3d;
  stroke-width: 3.2;
}
.wire.bad {
  stroke: #c0392b;
  stroke-dasharray: 7 4;
}
.wire.preview {
  stroke: #ff8a3d;
  stroke-dasharray: 5 4;
  stroke-width: 2;
  pointer-events: none;
}
.handle {
  fill: #fff;
  stroke: #ff8a3d;
  stroke-width: 2;
  cursor: move;
}
.sk-zoom {
  position: absolute;
  right: 14px;
  bottom: 14px;
  display: flex;
  gap: 6px;
}
.sk-zoom button {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  border: 1px solid #dcdad6;
  background: #fff;
  cursor: pointer;
  font-size: 14px;
  color: #3c4048;
}
.sk-zoom button:last-child {
  width: auto;
  padding: 0 9px;
  font-size: 12px;
}
.sk-menu {
  position: absolute;
  z-index: 30;
  min-width: 152px;
  padding: 5px;
  background: #fff;
  border: 1px solid #e2dfda;
  border-radius: 8px;
  box-shadow: 0 12px 30px -14px rgba(20, 24, 32, 0.32);
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.sk-menu button {
  border: 0;
  background: transparent;
  text-align: left;
  padding: 7px 10px;
  border-radius: 5px;
  font: 12.5px/1.2 inherit;
  color: #2b2f36;
  cursor: pointer;
  white-space: nowrap;
}
.sk-menu button:hover:not(:disabled) {
  background: #f5f2ee;
}
.sk-menu button:disabled {
  color: #b9bdc4;
  cursor: default;
}
.sk-menu button.on {
  color: #d96a1c;
  font-weight: 600;
}
.sk-menu button.danger {
  color: #b33a2b;
}
.sk-menu hr {
  border: 0;
  border-top: 1px solid #f0eeeb;
  margin: 4px 2px;
}
.sk-flags {
  position: absolute;
  left: 14px;
  top: 12px;
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: #565b63;
  background: rgba(255, 255, 255, 0.9);
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid #eceae6;
}
.sk-flags label {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
.sk-empty {
  position: absolute;
  left: 50%;
  top: 44%;
  transform: translate(-50%, -50%);
  text-align: center;
  font-size: 13px;
  line-height: 1.9;
  color: #9a9ea5;
  pointer-events: none;
}
.sk-conf {
  border-top: 1px solid #f3d6d2;
  background: #fdf4f3;
  padding: 8px 14px;
  font-size: 12.5px;
  color: #a5362a;
}
.sk-conf b {
  margin-right: 8px;
}
.sk-conf ul {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
}
.sk-conf li {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #c0392b;
  flex: none;
}
.link {
  border: 0;
  background: none;
  color: #a5362a;
  text-decoration: underline;
  font-size: 12px;
  cursor: pointer;
  padding: 0 4px;
}
.sk-foot {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 6px 14px;
  border-top: 1px solid #eceae6;
  background: #fff;
  font-size: 11.5px;
  color: #9a9ea5;
}
.grow {
  flex: 1;
}
/* 自动接线方案面板 */
.sk-modal {
  position: fixed;
  inset: 52px 0 0 0;
  z-index: 60;
  background: rgba(18, 22, 28, 0.28);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 42px 16px 24px;
  overflow: auto;
}
.sk-plan {
  width: min(600px, 100%);
  max-height: calc(100vh - 120px);
  display: flex;
  flex-direction: column;
  background: #fff;
  border: 1px solid #e2dfda;
  border-radius: 10px;
  box-shadow: 0 18px 50px rgba(24, 28, 36, 0.18);
  overflow: hidden;
}
.sk-plan-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px 18px 12px;
  border-bottom: 1px solid #eeeae4;
}
.sk-plan-head h3 {
  margin: 0 0 4px;
  font-size: 15px;
  color: #1f2329;
}
.sk-plan-head p {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: #7a7f87;
}
.sk-plan-head .ghost {
  flex: 0 0 auto;
  margin-left: auto;
}
.sk-plan-body {
  padding: 12px 18px 14px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sk-plan-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: #6b7078;
}
.sk-plan-tools .grow {
  flex: 1;
}
.sk-plan-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sk-plan-list li {
  border: 1px solid #ece8e1;
  border-radius: 7px;
  padding: 8px 10px;
  background: #fffdfa;
}
.sk-plan-list li.off {
  opacity: 0.5;
  background: #faf9f7;
}
.sk-plan-list label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 12.5px;
  color: #2d3138;
}
.sk-plan-list input {
  margin: 0;
  accent-color: #ff8a3d;
}
.sk-kind {
  flex: 0 0 auto;
  min-width: 40px;
  text-align: center;
  font-size: 11px;
  line-height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  color: #9a4d12;
  background: #fff0e3;
  border: 1px solid #ffd4b3;
}
.sk-kind[data-kind='power'] {
  color: #b42318;
  background: #fef1ef;
  border-color: #f7c5bf;
}
.sk-kind[data-kind='ground'] {
  color: #3b414a;
  background: #f0f1f3;
  border-color: #d9dce1;
}
.sk-kind[data-kind='i2c'],
.sk-kind[data-kind='uart'],
.sk-kind[data-kind='spi'] {
  color: #175cd3;
  background: #eff6ff;
  border-color: #bfd8ff;
}
.sk-conn {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sk-conn b {
  font-weight: 600;
}
.sk-conn i {
  font-style: normal;
  color: #b08968;
}
.sk-plan-list li p {
  margin: 4px 0 0 24px;
  font-size: 11.5px;
  line-height: 1.5;
  color: #858a92;
}
.sk-plan-empty {
  margin: 6px 0;
  font-size: 13px;
  color: #6b7078;
}
.sk-plan-warn {
  font-size: 12px;
  line-height: 1.55;
  color: #92400e;
  background: #fffbeb;
  border: 1px solid #f5e0a3;
  border-radius: 6px;
  padding: 7px 9px;
}
.sk-plan-skip {
  margin: 2px 0 0;
  padding-left: 16px;
  font-size: 11.5px;
  line-height: 1.6;
  color: #8b9098;
}
.sk-plan-skip b {
  font-weight: 600;
  color: #6b7078;
}
.sk-plan-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid #eeeae4;
  background: #fcfbf9;
}
.sk-plan .primary {
  background: #ff8a3d;
  border-color: #ff8a3d;
  color: #fff;
}
.sk-plan .primary:hover:not(:disabled) {
  background: #d9711f;
  border-color: #d9711f;
}
.sk-plan .primary:disabled {
  opacity: 0.45;
  cursor: default;
}
.auto-wire:not(:disabled) {
  color: #c25a12;
  border-color: #ffcfae;
  background: #fff6ef;
}
.auto-wire:not(:disabled):hover {
  background: #ffeadb;
}
.sk-tpl-note {
  position: absolute;
  left: 12px;
  top: 12px;
  z-index: 5;
  max-width: min(620px, calc(100% - 24px));
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 11px 9px 12px;
  background: rgba(255, 252, 247, 0.96);
  border: 1px solid #ffd9ba;
  border-left: 3px solid #ff8a3d;
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(60, 40, 20, 0.08);
  font-size: 12px;
  line-height: 1.6;
  color: #5d534a;
}
.sk-tpl-note b {
  display: block;
  margin-bottom: 2px;
  color: #2b2f36;
  font-size: 12.5px;
}
.sk-tpl-note .link {
  flex: 0 0 auto;
  font-size: 12px;
  white-space: nowrap;
}
</style>
