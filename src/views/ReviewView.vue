<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { RouterLink } from 'vue-router'
import { parts } from '../data/index.js'
import { catLabel, catOrder, CATEGORIES } from '../data/categories.js'
import { statusLabel } from '../data/status.js'
import { searchParts } from '../data/search.js'
import {
  fmtDate,
  fmtSpec,
  fnLabel,
  viewLabel,
  connectorLabel,
  currentLabel,
} from '../data/labels.js'
import ModelViewer from '../components/ModelViewer.vue'
import RotateBox from '../components/RotateBox.vue'

/**
 * 资料核查台。
 *
 * 定位：内部工作页，不进搜索引擎。左边排队、右边逐件对照资料，
 * 发现哪块不对就点标签 + 写一句备注；通过的直接进下一件。
 *
 * 记录先写 localStorage，本地 serve.mjs 在跑时再顺手 POST 到
 * data/reviews/latest.json —— 豆包可以直接读这个文件，不用再手工转述。
 */

const LS_KEY = 'pl-review-v1'

const TAGS = [
  { id: 'dimension', label: '尺寸/外形', desc: '长宽高、板框不对' },
  { id: 'hole', label: '安装孔', desc: '缺失、位置、孔径不对' },
  { id: 'header', label: '排针/脚孔', desc: '位置、数量、间距不对' },
  { id: 'pin', label: '引脚顺序', desc: '脚序、丝印、标注对不上' },
  { id: 'diagram', label: '引脚图', desc: '图面与实物对不上' },
  { id: 'model', label: '3D 模型', desc: '模型、孔位、朝向有问题' },
  { id: 'photo', label: '照片', desc: '错图、缺图、不清晰' },
  { id: 'spec', label: '参数/文案', desc: '参数、描述、字段冲突' },
  { id: 'missing', label: '资料缺失', desc: '缺字段、来源或链接' },
  { id: 'other', label: '其他', desc: '' },
]
const TAG_MAP = Object.fromEntries(TAGS.map((t) => [t.id, t]))

const VERDICTS = [
  { id: 'pass', label: '通过', icon: '✓' },
  { id: 'issue', label: '有问题', icon: '!' },
  { id: 'unsure', label: '存疑', icon: '?' },
]
const VERDICT_MAP = Object.fromEntries(VERDICTS.map((v) => [v.id, v]))

const GRADE_LABEL = {
  surveyed: '实物标图折算',
  cad: '厂商 CAD 图纸',
  approximate: '近似板框',
}

// 按站点分类顺序排队（主控 → 传感器 → 驱动 → …），同类内沿用站点排序
const orderedParts = [...parts].sort((a, b) => catOrder(a.category) - catOrder(b.category))
const byDir = Object.fromEntries(parts.map((p) => [p.dir, p]))

/* ---------------- 状态 ---------------- */

const items = reactive({})
const currentDir = ref(orderedParts[0]?.dir ?? '')
const filter = reactive({ q: '', cat: '', verdict: 'all', onlyFlags: false })

const photoIdx = ref(0)
const svgRot = ref(0)
const photoRot = ref(0)

function rotBy(cur, delta) {
  return ((cur + delta) % 360 + 360) % 360
}

const saveState = ref('local') // local | saving | synced
const lastSavedAt = ref('')
const summaryOpen = ref(false)
const copiedAt = ref('')
const summaryEl = ref(null)
const listEl = ref(null)

const current = computed(() => byDir[currentDir.value] ?? null)
const currentRec = computed(() => {
  const r = items[currentDir.value]
  return {
    verdict: r?.verdict ?? '',
    tags: r?.tags ?? [],
    note: r?.note ?? '',
  }
})
const currentFlags = computed(() => (current.value ? flagsOf(current.value) : []))
const currentPhotos = computed(() => current.value?.photos ?? [])
const currentPhoto = computed(() => {
  const list = currentPhotos.value
  if (!list.length) return null
  return list[Math.min(photoIdx.value, list.length - 1)] ?? null
})
const currentPins = computed(() => current.value?.pinmap?.pins ?? [])

/* ---------------- 记录读写 ---------------- */

function normalizeRec(r) {
  const verdict = ['pass', 'issue', 'unsure'].includes(r?.verdict) ? r.verdict : ''
  const tags = Array.isArray(r?.tags) ? r.tags.filter((t) => TAG_MAP[t]) : []
  return {
    verdict,
    tags,
    note: typeof r?.note === 'string' ? r.note : '',
    updatedAt: typeof r?.updatedAt === 'string' ? r.updatedAt : '',
  }
}

function ensure(dir) {
  if (!items[dir]) items[dir] = normalizeRec(null)
  return items[dir]
}

function verdictOf(dir) {
  return items[dir]?.verdict ?? ''
}

function tagsOf(dir) {
  return items[dir]?.tags ?? []
}

let saveTimer = null
let copyTimer = null

function payload() {
  let pass = 0
  let issue = 0
  let unsure = 0
  for (const p of orderedParts) {
    const v = items[p.dir]?.verdict
    if (v === 'pass') pass++
    else if (v === 'issue') issue++
    else if (v === 'unsure') unsure++
  }
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    summary: buildSummary(),
    counts: { total: orderedParts.length, done: pass + issue + unsure, pass, issue, unsure, left: orderedParts.length - pass - issue - unsure },
    items: JSON.parse(JSON.stringify(items)),
  }
}

function persist() {
  const data = payload()
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data))
  } catch {
    /* 配额满或隐私模式：至少让内存里的状态继续可用 */
  }
  saveState.value = 'saving'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(syncRemote, 450)
}

async function syncRemote() {
  try {
    const res = await fetch('/__review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload()),
      keepalive: true,
    })
    if (!res.ok) throw new Error(String(res.status))
    const out = await res.json()
    saveState.value = 'synced'
    lastSavedAt.value = out.savedAt || new Date().toISOString()
  } catch {
    saveState.value = 'local'
  }
}

async function loadRemote() {
  try {
    const res = await fetch('/__review', { cache: 'no-store' })
    if (!res.ok) throw new Error(String(res.status))
    const data = await res.json()
    if (data?.items && typeof data.items === 'object') {
      for (const [dir, raw] of Object.entries(data.items)) {
        if (!byDir[dir]) continue
        const r = normalizeRec(raw)
        const cur = items[dir]
        if (!cur || (r.updatedAt || '') > (cur.updatedAt || '')) items[dir] = r
      }
      if (data.savedAt) lastSavedAt.value = data.savedAt
    }
    saveState.value = 'synced'
  } catch {
    saveState.value = 'local'
  }
}

/* ---------------- 自动检查 ---------------- */

function flagsOf(p) {
  const out = []
  const m = p.mechanical
  if (!m) {
    out.push('无机械数据')
  } else {
    if (m.grade === 'approximate') out.push('机械：近似板框')
    else if (!m.grade) out.push('机械：未标等级')
    if (!m.outline) out.push('缺板框轮廓')

    const holes = m.mount_holes?.length ?? 0
    const mount = p.interfaces?.mechanical?.mount
    if (
      !holes &&
      m.mount_holes_source !== 'confirmed_none' &&
      m.pin_holes_source !== 'not_applicable' &&
      mount !== 'adhesive'
    ) {
      out.push('无安装孔记录')
    }

    const h = m.headers
    if (h?.count) {
      const expected = (h.rows || 1) * h.count
      const matched = String(h.pin_order?.matched ?? '')
      const mm = matched.match(/(\d+)\s*\/\s*(\d+)/)
      if (!mm) out.push('排针未写引脚映射')
      else if (Number(mm[1]) !== Number(mm[2]) || Number(mm[2]) !== expected) {
        out.push(`引脚映射 ${matched}（排针 ${expected}）`)
      }
    }
  }

  if (!p.dimensions?.length) out.push('缺外形尺寸')
  if (!p.pinmap) out.push('无引脚图')
  else if (p.pinmap.verified === false) out.push('引脚图未核')
  else if (p.pinmap.verified == null) out.push('引脚图未标核对')
  if (!p.photos?.length) out.push('无实拍')
  if (!p.glbUrl || p.model?.status === 'none') out.push('无 3D 模型')
  return out
}

/* ---------------- 统计与筛选 ---------------- */

const counts = computed(() => {
  let pass = 0
  let issue = 0
  let unsure = 0
  for (const p of orderedParts) {
    const v = items[p.dir]?.verdict
    if (v === 'pass') pass++
    else if (v === 'issue') issue++
    else if (v === 'unsure') unsure++
  }
  const done = pass + issue + unsure
  return { total: orderedParts.length, done, pass, issue, unsure, left: orderedParts.length - done }
})

const pct = computed(() => (counts.value.total ? Math.round((counts.value.done / counts.value.total) * 100) : 0))

const qHits = computed(() => {
  const q = filter.q.trim()
  if (!q) return null
  return new Set(searchParts(q).map((r) => r.path.replace(/^\/+/, '').replace(/\/+$/, '')))
})

const filtered = computed(() =>
  orderedParts.filter((p) => {
    if (filter.cat && p.category !== filter.cat) return false
    const v = verdictOf(p.dir)
    if (filter.verdict === 'left' && v) return false
    if (['pass', 'issue', 'unsure'].includes(filter.verdict) && v !== filter.verdict) return false
    if (filter.onlyFlags && !flagsOf(p).length) return false
    if (qHits.value && !qHits.value.has(p.dir)) return false
    return true
  })
)

const filteredIndex = computed(() => filtered.value.findIndex((p) => p.dir === currentDir.value))

watch(filtered, (list) => {
  if (!list.length) return
  if (!list.some((p) => p.dir === currentDir.value)) select(list[0].dir)
})

watch(currentDir, () => {
  photoIdx.value = 0
  svgRot.value = 0
  photoRot.value = 0
})

function setFilter(key, val) {
  if (key === 'verdict') {
    filter.verdict = val === 'all' ? 'all' : filter.verdict === val ? 'all' : val
    return
  }
  filter[key] = filter[key] === val ? '' : val
}

function select(dir) {
  if (!byDir[dir]) return
  currentDir.value = dir
  copiedAt.value = ''
  nextTick(() => {
    const el = listEl.value?.querySelector(`[data-dir="${dir}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function move(step) {
  const list = filtered.value
  if (!list.length) return
  let i = list.findIndex((p) => p.dir === currentDir.value)
  if (i < 0) i = 0
  const next = (i + step + list.length) % list.length
  select(list[next].dir)
}

function nextUnprocessed() {
  const list = filtered.value
  if (!list.length) return
  const i = list.findIndex((p) => p.dir === currentDir.value)
  for (let k = 1; k <= list.length; k++) {
    const p = list[(Math.max(i, 0) + k) % list.length]
    if (!verdictOf(p.dir)) {
      select(p.dir)
      return
    }
  }
}

/* ---------------- 打标签 ---------------- */

function setVerdict(v) {
  const dir = currentDir.value
  if (!dir) return
  const r = ensure(dir)
  const wasIssue = r.verdict === 'issue' || (r.tags?.length ?? 0) > 0
  r.verdict = v
  // 通过时清掉问题标签；如果之前记的是问题备注，也一并清掉，避免"通过"里留着矛盾描述
  if (v === 'pass') {
    r.tags = []
    if (wasIssue) r.note = ''
  }
  r.updatedAt = new Date().toISOString()
  persist()
  if (v === 'pass') nextUnprocessed()
}

function toggleTag(id) {
  const dir = currentDir.value
  if (!dir) return
  const r = ensure(dir)
  const set = new Set(r.tags || [])
  if (set.has(id)) set.delete(id)
  else set.add(id)
  r.tags = [...set]
  if (r.tags.length && r.verdict !== 'issue') r.verdict = 'issue'
  r.updatedAt = new Date().toISOString()
  persist()
}

function clearCurrent() {
  const dir = currentDir.value
  if (!dir) return
  delete items[dir]
  persist()
}

/* ---------------- 汇总 ---------------- */

function fmtNow() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function itemLine(p, r) {
  const tags = (r.tags ?? []).map((id) => TAG_MAP[id]?.label ?? id).join('、')
  const fl = flagsOf(p)
  const lines = [`- ${p.name}  \`${p.dir}\``]
  if (tags) lines.push(`  - 标签：${tags}`)
  if (r.note?.trim()) lines.push(`  - 备注：${r.note.trim().replace(/\r?\n/g, ' / ')}`)
  if (fl.length) lines.push(`  - 自动提示：${fl.join('；')}`)
  return lines.join('\n')
}

function buildSummary() {
  const c = counts.value
  const lines = []
  lines.push(`【零件资料核查汇总】${fmtNow()}`)
  lines.push(
    `已处理 ${c.done}/${c.total}：通过 ${c.pass} · 有问题 ${c.issue} · 存疑 ${c.unsure} · 未检验 ${c.left}`
  )

  const catBits = CATEGORIES.map((cat) => {
    const list = orderedParts.filter((p) => p.category === cat.key)
    if (!list.length) return ''
    const done = list.filter((p) => verdictOf(p.dir)).length
    return `${cat.label} ${done}/${list.length}`
  }).filter(Boolean)
  if (catBits.length) lines.push(`按分类：${catBits.join('；')}`)

  for (const v of ['issue', 'unsure']) {
    const rows = orderedParts
      .map((p) => ({ p, r: items[p.dir] }))
      .filter((x) => x.r?.verdict === v)
    if (!rows.length) continue
    lines.push('', `## ${VERDICT_MAP[v].label}（${rows.length}）`)
    for (const { p, r } of rows) lines.push(itemLine(p, r))
  }

  const passed = orderedParts.filter((p) => items[p.dir]?.verdict === 'pass')
  if (passed.length) {
    lines.push('', `## 通过（${passed.length}）`)
    for (const p of passed) {
      const note = items[p.dir]?.note?.trim()
      lines.push(`- ${p.name}  \`${p.dir}\`${note ? ` — ${note.replace(/\r?\n/g, ' / ')}` : ''}`)
    }
  }

  const left = orderedParts.filter((p) => !verdictOf(p.dir))
  if (left.length) {
    lines.push('', `## 未检验（${left.length}）`)
    for (const cat of CATEGORIES) {
      const list = left.filter((p) => p.category === cat.key)
      if (!list.length) continue
      lines.push(`- ${cat.label}（${list.length}）：${list.map((p) => p.name).join('、')}`)
    }
  }
  return lines.join('\n')
}

const summaryText = computed(() => buildSummary())

async function copySummary() {
  const text = summaryText.value
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const el = summaryEl.value
    if (el) {
      el.focus()
      el.select()
      try {
        document.execCommand('copy')
      } catch {
        /* 浏览器不允许时，用户仍可手动全选复制 */
      }
    }
  }
  copiedAt.value = fmtNow()
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => (copiedAt.value = ''), 2400)
}

function download(name, content, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function downloadSummary() {
  const stamp = fmtNow().replace(/[-: ]/g, '')
  download(`零件核查汇总-${stamp}.md`, summaryText.value + '\n', 'text/markdown;charset=utf-8')
}

function downloadJson() {
  const stamp = fmtNow().replace(/[-: ]/g, '')
  download(`零件核查记录-${stamp}.json`, JSON.stringify(payload(), null, 2) + '\n', 'application/json;charset=utf-8')
}

/* ---------------- 展示格式化 ---------------- */


function fmtNum(v) {
  if (typeof v !== 'number') return v ?? '—'
  return Number.isInteger(v) ? v : +v.toFixed(2)
}
function gradeClass(p) {
  const g = p?.mechanical?.grade
  if (g === 'surveyed' || g === 'cad') return 'ok'
  if (g === 'approximate') return 'warn'
  return 'bad'
}
function priceText(p) {
  const r = p?.price_summary?.range
  if (!Array.isArray(r) || r.length !== 2) return ''
  return r[0] === r[1] ? `¥${r[0]}` : `¥${r[0]}–${r[1]}`
}

function sizeText(p) {
  const d = p.dimensions ?? {}
  if (!d.length) return '—'
  const nums = [d.length, d.width, d.height].map((v) =>
    typeof v === 'number' ? (Number.isInteger(v) ? v : +v.toFixed(1)) : '—'
  )
  return `${nums.join(' × ')} mm`
}

function gradeText(p) {
  const g = p.mechanical?.grade
  return GRADE_LABEL[g] ?? (g || '未标')
}

function voltageText(p) {
  const el = p.interfaces?.electrical ?? {}
  const v = el.input_voltage
  if (!Array.isArray(v) || v.length !== 2) return '—'
  if (v[0] === 0) return `额定 ${v[1]} V`
  return v[0] === v[1] ? `${v[0]} V` : `${v[0]}–${v[1]} V`
}

function currentText(p) {
  const c = p.interfaces?.electrical?.supply_current_ma
  if (!c || typeof c !== 'object') return '—'
  return Object.entries(c)
    .filter(([, v]) => typeof v === 'number')
    .map(([k, v]) => `${currentLabel(k)} ${v}mA`)
    .join(' / ')
}

function pinState(pm) {
  if (!pm) return { text: '无引脚图', cls: 'bad' }
  if (pm.verified === true) return { text: '已核', cls: 'ok' }
  if (pm.verified === false) return { text: '未核', cls: 'bad' }
  return { text: '未标核对', cls: 'warn' }
}

function mechSource(p) {
  return p.mechanical?.source ?? null
}

function headerSummary(h) {
  if (!h) return []
  const out = [
    ['排列', `${h.rows ?? 1} × ${h.count ?? '—'}`],
    ['节距', h.pitch_mm != null ? `${h.pitch_mm} mm` : '—'],
    ['方向', h.along === 'z' ? '沿板宽 (z)' : h.axis === 'y' ? '沿板长 (y)' : '沿板长 (x)'],
    ['首脚', [
      h.first_x_mm != null ? `x ${h.first_x_mm}` : '',
      h.first_y_mm != null ? `y ${h.first_y_mm}` : '',
      h.first_z_mm != null ? `z ${h.first_z_mm}` : '',
    ].filter(Boolean).join(' / ') || '—'],
  ]
  if (h.row_gap_mm != null) out.push(['排距', `${h.row_gap_mm} mm`])
  if (h.single_side) out.push(['单侧', h.single_side])
  if (h.group_offset_mm != null) out.push(['分组偏移', `${h.group_offset_mm} mm`])
  if (h.pin_order) {
    const po = h.pin_order
    const bits = []
    if (po.side_a_row) bits.push(`a 排=${po.side_a_row}`)
    if (po.side_a_reversed != null) bits.push(`a ${po.side_a_reversed ? '反' : '正'}`)
    if (po.side_b_reversed != null) bits.push(`b ${po.side_b_reversed ? '反' : '正'}`)
    if (po.matched) bits.push(`匹配 ${po.matched}`)
    if (bits.length) out.push(['脚序', bits.join(' · ')])
  }
  if (h.source) out.push(['来源', h.source])
  return out
}

const editingNote = computed({
  get: () => currentRec.value.note,
  set: (v) => {
    const dir = currentDir.value
    if (!dir) return
    const r = ensure(dir)
    r.note = v
    r.updatedAt = new Date().toISOString()
    persist()
  },
})

/* ---------------- 键盘快捷键 ---------------- */

function onKey(e) {
  if (summaryOpen.value) {
    if (e.key === 'Escape') summaryOpen.value = false
    return
  }
  const tag = (e.target?.tagName ?? '').toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
  if (e.key === 'ArrowLeft' || e.key === 'k') {
    e.preventDefault()
    move(-1)
  } else if (e.key === 'ArrowRight' || e.key === 'j') {
    e.preventDefault()
    move(1)
  } else if (e.key === '1') {
    setVerdict('pass')
  } else if (e.key === '2') {
    setVerdict('issue')
  } else if (e.key === '3') {
    setVerdict('unsure')
  } else if (e.key === '/') {
    e.preventDefault()
    document.querySelector('.rv-search')?.focus()
  }
}

onMounted(async () => {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (raw) {
      const data = JSON.parse(raw)
      if (data?.items && typeof data.items === 'object') {
        for (const [dir, rec] of Object.entries(data.items)) {
          if (byDir[dir]) items[dir] = normalizeRec(rec)
        }
      }
      if (data?.savedAt) lastSavedAt.value = data.savedAt
      if (byDir[data?.current]) currentDir.value = data.current
    }
  } catch {
    /* 坏数据就当没有 */
  }
  await loadRemote()
  if (Object.keys(items).length) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ ...payload(), current: currentDir.value }))
    } catch {
      /* ignore */
    }
    syncRemote()
  }
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  clearTimeout(saveTimer)
  clearTimeout(copyTimer)
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ ...payload(), current: currentDir.value }))
  } catch {
    /* ignore */
  }
})

watch(currentDir, (dir) => {
  try {
    const raw = localStorage.getItem(LS_KEY)
    const data = raw ? JSON.parse(raw) : {}
    localStorage.setItem(LS_KEY, JSON.stringify({ ...data, current: dir }))
  } catch {
    /* ignore */
  }
})
</script>

<template>
  <div class="review-page">
    <header class="rv-head">
      <div>
        <p class="rv-kicker">REVIEW WORKBENCH</p>
        <h1>资料核查台</h1>
        <p class="rv-lede">
          逐件对照实物照片、引脚图与 3D，把不对的地方打上标签。记录自动存在浏览器里，并同步到项目
          <code>data/reviews/latest.json</code>，豆包可以直接读取。
        </p>
      </div>
      <div class="rv-head-actions">
        <span class="rv-sync" :class="saveState" :title="lastSavedAt ? `最近保存：${lastSavedAt}` : ''">
          <template v-if="saveState === 'synced'">● 已同步到项目</template>
          <template v-else-if="saveState === 'saving'">◌ 保存中…</template>
          <template v-else>● 已保存在浏览器</template>
        </span>
        <button class="rv-primary" @click="summaryOpen = true">汇总并告诉豆包</button>
      </div>
    </header>

    <section class="rv-stats" aria-label="核查进度">
      <button class="rv-stat" :class="{ on: filter.verdict === 'all' }" @click="setFilter('verdict', 'all')">
        <b>{{ counts.total }}</b><span>全部</span>
      </button>
      <button class="rv-stat" :class="{ on: filter.verdict === 'left' }" @click="setFilter('verdict', 'left')">
        <b>{{ counts.left }}</b><span>未检验</span>
      </button>
      <button class="rv-stat ok" :class="{ on: filter.verdict === 'pass' }" @click="setFilter('verdict', 'pass')">
        <b>{{ counts.pass }}</b><span>通过</span>
      </button>
      <button class="rv-stat bad" :class="{ on: filter.verdict === 'issue' }" @click="setFilter('verdict', 'issue')">
        <b>{{ counts.issue }}</b><span>有问题</span>
      </button>
      <button class="rv-stat warn" :class="{ on: filter.verdict === 'unsure' }" @click="setFilter('verdict', 'unsure')">
        <b>{{ counts.unsure }}</b><span>存疑</span>
      </button>
      <div class="rv-progress" :title="`已处理 ${counts.done} / ${counts.total}`">
        <div class="rv-progress-bar"><i :style="{ width: pct + '%' }"></i></div>
        <span>{{ counts.done }} / {{ counts.total }} · {{ pct }}%</span>
      </div>
    </section>

    <section class="rv-filters">
      <div class="rv-search-wrap">
        <span>⌕</span>
        <input
          v-model="filter.q"
          class="rv-search"
          type="search"
          placeholder="搜名称 / 型号 / 拼音，例如 mpu6050、kaifaban（/ 聚焦）"
          autocomplete="off"
          spellcheck="false"
        />
        <button v-if="filter.q" class="rv-clear" @click="filter.q = ''">清除</button>
      </div>
      <div class="rv-cats">
        <button class="rv-chip" :class="{ on: !filter.cat }" @click="filter.cat = ''">全部</button>
        <button
          v-for="c in CATEGORIES"
          :key="c.key"
          class="rv-chip"
          :class="{ on: filter.cat === c.key }"
          @click="filter.cat = filter.cat === c.key ? '' : c.key"
        >
          {{ c.label }}
        </button>
      </div>
      <label class="rv-check">
        <input v-model="filter.onlyFlags" type="checkbox" />
        只看有自动提示的
      </label>
    </section>

    <div class="rv-layout">
      <aside class="rv-side">
        <div class="rv-side-head">
          <b>待检清单</b>
          <span>{{ filtered.length }} / {{ orderedParts.length }}</span>
        </div>
        <div ref="listEl" class="rv-list">
          <button
            v-for="p in filtered"
            :key="p.dir"
            class="rv-item"
            :class="['v-' + (verdictOf(p.dir) || 'none'), { on: p.dir === currentDir }]"
            :data-dir="p.dir"
            @click="select(p.dir)"
          >
            <span class="rv-dot">{{ verdictOf(p.dir) ? VERDICT_MAP[verdictOf(p.dir)].icon : '·' }}</span>
            <span class="rv-item-main">
              <b>{{ p.name }}</b>
              <i>{{ catLabel(p.category) }} · {{ p.dir }}</i>
            </span>
            <span class="rv-item-meta">
              <em v-if="tagsOf(p.dir).length" class="tag">{{ tagsOf(p.dir).length }} 标签</em>
              <em v-if="flagsOf(p).length" class="flag">{{ flagsOf(p).length }} 提示</em>
            </span>
          </button>
          <div v-if="!filtered.length" class="rv-list-empty">当前筛选下没有零件</div>
        </div>
      </aside>

      <main v-if="current" class="rv-main">
        <div class="rv-bar">
          <div class="rv-nav">
            <button :disabled="!filtered.length" title="上一件（← / k）" @click="move(-1)">← 上一件</button>
            <button :disabled="!filtered.length" title="下一件（→ / j）" @click="move(1)">下一件 →</button>
          </div>
          <span class="rv-idx">
            <template v-if="filteredIndex >= 0">筛选内 {{ filteredIndex + 1 }} / {{ filtered.length }} · </template>
            全库 {{ orderedParts.indexOf(current) + 1 }} / {{ orderedParts.length }}
          </span>
        </div>

        <div class="rv-title-row">
          <div class="rv-title-main">
            <h2>{{ current.name }}</h2>
            <div class="rv-meta">
              <span class="rv-badge cat">{{ catLabel(current.category) }}</span>
              <span class="rv-badge" :class="'st-' + (current.status || 'draft')">{{ statusLabel(current.status) }}</span>
              <span class="rv-badge" :class="gradeClass(current)">机械 · {{ gradeText(current) }}</span>
              <span class="rv-badge" :class="pinState(current.pinmap).cls">引脚 · {{ pinState(current.pinmap).text }}</span>
              <span class="rv-badge mono">{{ current.dir }}</span>
            </div>
          </div>
          <div class="rv-title-links">
            <RouterLink :to="`/${current.dir}/`" target="_blank" class="rv-link">打开详情页 ↗</RouterLink>
          </div>
        </div>

        <div class="rv-autochk" :class="{ ok: !currentFlags.length }">
          <span class="rv-autochk-label">自动检查</span>
          <span v-if="!currentFlags.length" class="rv-okchip">字段齐全，没有自动提示</span>
          <span v-for="f in currentFlags" :key="f" class="rv-flagchip">{{ f }}</span>
          <span class="rv-autochk-hint">仅查字段缺失与等级，内容对错仍需对照资料</span>
        </div>

        <!-- 打标签 -->
        <section class="rv-review">
          <div class="rv-verdicts">
            <span class="rv-label">结论</span>
            <button
              v-for="v in VERDICTS"
              :key="v.id"
              class="rv-vbtn"
              :class="[v.id, { on: currentRec.verdict === v.id }]"
              :title="v.id === 'pass' ? '标记通过并跳到下一件未检验（1）' : v.id === 'issue' ? '标记有问题（2）' : '标记存疑（3）'"
              @click="setVerdict(v.id)"
            >
              <i>{{ v.icon }}</i>{{ v.label }}
            </button>
            <button v-if="currentRec.verdict || currentRec.tags.length || currentRec.note" class="rv-reset" @click="clearCurrent">
              清除本件记录
            </button>
            <span class="rv-keys">← → 切件 · 1 通过并下一件 · 2 有问题 · 3 存疑</span>
          </div>

          <div class="rv-tags">
            <span class="rv-label">问题标签</span>
            <button
              v-for="t in TAGS"
              :key="t.id"
              class="rv-tag"
              :class="{ on: currentRec.tags.includes(t.id) }"
              :title="t.desc"
              @click="toggleTag(t.id)"
            >
              {{ t.label }}
            </button>
          </div>

          <textarea
            v-model="editingNote"
            class="rv-note"
            rows="2"
            placeholder="备注一句：哪里不对、实际应该是什么（例如：安装孔应靠近排针端；引脚图缺了 RST 标注）"
          ></textarea>
        </section>

        <!-- 三图同屏：引脚图 / 实拍 / 3D -->
        <div class="rv-previews">
          <section class="rv-pcard">
            <div class="rv-phead">
              <b>引脚图</b>
              <div class="rv-phead-r">
                <span>{{ current.pinmap ? currentPins.length + ' 脚' : '无 pinmap' }}</span>
                <button class="rv-rot" title="左转 90°" :disabled="!current.svg" @click="svgRot = rotBy(svgRot, -90)">↺</button>
                <button class="rv-rot" title="右转 90°" :disabled="!current.svg" @click="svgRot = rotBy(svgRot, 90)">↻</button>
                <button v-if="svgRot" class="rv-rot deg" title="点击复位" @click="svgRot = 0">{{ svgRot }}°</button>
              </div>
            </div>
            <div class="rv-pane">
              <div v-if="current.svg" class="rv-svgbox">
                <RotateBox :rot="svgRot">
                  <div class="board-svg" v-html="current.svg"></div>
                </RotateBox>
              </div>
              <div v-else class="rv-missing">无 board.svg</div>
            </div>
            <p class="rv-cap">
              {{ current.pinmap?.board?.orientation ? '朝向：' + current.pinmap.board.orientation : '无朝向说明' }}
            </p>
          </section>

          <section class="rv-pcard">
            <div class="rv-phead">
              <b>实物照片</b>
              <div class="rv-phead-r">
                <span>{{ currentPhotos.length }} 张</span>
                <button class="rv-rot" title="左转 90°" :disabled="!currentPhoto" @click="photoRot = rotBy(photoRot, -90)">↺</button>
                <button class="rv-rot" title="右转 90°" :disabled="!currentPhoto" @click="photoRot = rotBy(photoRot, 90)">↻</button>
                <button v-if="photoRot" class="rv-rot deg" title="点击复位" @click="photoRot = 0">{{ photoRot }}°</button>
              </div>
            </div>
            <div class="rv-pane">
              <template v-if="currentPhoto">
                <div class="rv-photomain">
                  <RotateBox :rot="photoRot">
                    <img :src="currentPhoto.url" :alt="`${current.name} ${currentPhoto.view || ''}`" />
                  </RotateBox>
                </div>
                <div v-if="currentPhotos.length > 1" class="rv-thumbs">
                  <button
                    v-for="(ph, i) in currentPhotos"
                    :key="i"
                    :class="{ on: i === Math.min(photoIdx, currentPhotos.length - 1) }"
                    :title="viewLabel(ph.view)"
                    @click="photoIdx = i; photoRot = 0"
                  >
                    <img :src="ph.url" :alt="ph.view || 'photo'" loading="lazy" />
                  </button>
                </div>
              </template>
              <div v-else class="rv-missing">无实拍照片</div>
            </div>
            <p v-if="currentPhoto" class="rv-cap">
              {{ viewLabel(currentPhoto.view) }}<template v-if="currentPhoto.file"> · {{ currentPhoto.file }}</template>
              <template v-if="currentPhoto.note"><br />{{ currentPhoto.note }}</template>
            </p>
          </section>

          <section class="rv-pcard">
            <div class="rv-phead">
              <b>3D 模型</b>
              <span>{{ current.glbUrl ? '可旋转 / 缩放' : '无模型' }}</span>
            </div>
            <div class="rv-pane rv-3dbox">
              <ModelViewer
                v-if="current.glbUrl"
                :key="current.dir"
                :src="current.glbUrl"
                :step-src="current.stepUrl ?? ''"
                :model-status="current.model?.status ?? ''"
                :dimensions="current.dimensions ?? {}"
                :mech="current.mechanical ?? null"
                :pins="currentPins"
                :name="current.id"
              />
              <div v-else class="rv-missing">无 3D 模型</div>
            </div>
          </section>
        </div>
        <p class="rv-preview-hint">
          三图同屏对照：先看实拍与引脚图是否一致，再看 3D 的孔位、排针朝向和尺寸标注；发现偏差直接在上面打标签。
        </p>

        <div class="rv-info-grid">
          <div class="rv-info-col">
            <!-- 电气 / 基本 -->
            <section class="rv-card">
              <h3>基本与电气</h3>
              <dl class="rv-kv">
                <dt>零件 ID</dt><dd class="mono">{{ current.id }}</dd>
                <dt>分类</dt><dd>{{ catLabel(current.category) }}<template v-if="current.subcategory"> · {{ current.subcategory }}</template></dd>
                <dt>别名</dt><dd>{{ current.aliases?.join('、') || '—' }}</dd>
                <dt>标签</dt><dd>{{ current.tags?.join('、') || '—' }}</dd>
                <dt>接口</dt><dd>{{ connectorLabel(current.interfaces?.electrical?.connector) || '—' }}</dd>
                <dt>逻辑电平</dt><dd>{{ current.interfaces?.electrical?.logic_voltage != null ? current.interfaces.electrical.logic_voltage + ' V' : '—' }}</dd>
                <dt>供电</dt><dd>{{ voltageText(current) }}</dd>
                <dt>5V 耐受</dt><dd>{{ current.interfaces?.electrical?.five_v_tolerant === true ? '是' : current.interfaces?.electrical?.five_v_tolerant === false ? '否' : '—' }}</dd>
                <dt>电流</dt><dd>{{ currentText(current) }}</dd>
                <dt>参考价</dt><dd>{{ priceText(current) || '—' }}</dd>
                <dt>库存</dt><dd>{{ current.stock?.qty ?? 0 }} 件{{ current.stock?.location ? ' · ' + current.stock.location : '' }}</dd>
              </dl>
              <p v-if="current.identity?.note" class="rv-text">{{ current.identity.note }}</p>
              <p v-if="current.interfaces?.electrical?.note" class="rv-text">
                <b>电气说明：</b>{{ current.interfaces.electrical.note }}
              </p>
            </section>

            <!-- 引脚 -->
            <section class="rv-card">
              <h3>
                引脚定义
                <span class="rv-h3-state" :class="pinState(current.pinmap).cls">{{ pinState(current.pinmap).text }}</span>
              </h3>
              <template v-if="current.pinmap">
                <dl class="rv-kv compact">
                  <dt>引脚数</dt><dd>{{ currentPins.length }}</dd>
                  <dt>板框注记</dt><dd>{{ current.pinmap.board?.width_mm ?? '—' }} × {{ current.pinmap.board?.height_mm ?? '—' }} mm</dd>
                  <dt>朝向</dt><dd>{{ current.pinmap.board?.orientation || '—' }}</dd>
                  <dt>核对时间</dt><dd>{{ fmtDate(current.pinmap.verified_at) || '—' }}</dd>
                </dl>
                <p v-if="current.pinmap.verified_note" class="rv-text"><b>核对备注：</b>{{ current.pinmap.verified_note }}</p>
                <p v-if="current.pinmap.source_note" class="rv-text"><b>来源：</b>{{ current.pinmap.source_note }}</p>
                <p v-if="current.pinmap.board?.note" class="rv-text"><b>板面：</b>{{ current.pinmap.board.note }}</p>
                <div v-if="currentPins.length" class="rv-table-wrap pins">
                  <table class="rv-table">
                    <thead><tr><th>#</th><th>丝印</th><th>ID</th><th>功能</th><th>侧</th><th>备注</th></tr></thead>
                    <tbody>
                      <tr v-for="(pin, i) in currentPins" :key="pin.id + '-' + i">
                        <td>{{ i + 1 }}</td>
                        <td><b>{{ pin.silkscreen || '—' }}</b></td>
                        <td class="mono">{{ pin.id || '—' }}</td>
                        <td>
                          <template v-if="pin.functions?.length">{{ pin.functions.map(fnLabel).join(' / ') }}</template>
                          <template v-else>—</template>
                          <span v-if="pin.gpio" class="mono"> · {{ pin.gpio }}</span>
                        </td>
                        <td>{{ pin.side || '—' }}</td>
                        <td>{{ pin.sub || pin.note || '' }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>
              <p v-else class="rv-emptyline">没有 pinmap.json。可先看电气接口说明，必要时补录引脚表。</p>
            </section>
          </div>
          <div class="rv-info-col">
            <!-- 机械 -->
            <section class="rv-card">
              <h3>外形、安装孔与排针</h3>
              <dl class="rv-kv">
                <dt>外形尺寸</dt><dd><b>{{ sizeText(current) }}</b><template v-if="current.dimensions?.weight"> · {{ current.dimensions.weight }} g</template></dd>
                <dt>机械等级</dt><dd>{{ gradeText(current) }}<span v-if="current.mechanical?.grade" class="mono"> ({{ current.mechanical.grade }})</span></dd>
                <dt>板框</dt>
                <dd>
                  <template v-if="current.mechanical?.outline">
                    {{ current.mechanical.outline.shape || '—' }} · {{ current.mechanical.outline.length_mm ?? '—' }} × {{ current.mechanical.outline.width_mm ?? '—' }} mm
                    <template v-if="current.mechanical.outline.corner_r_mm != null"> · R{{ current.mechanical.outline.corner_r_mm }}（{{ current.mechanical.outline.corner_r_source || '—' }}）</template>
                  </template>
                  <template v-else>—</template>
                </dd>
                <dt>板厚</dt><dd>{{ current.mechanical?.thickness_mm != null ? current.mechanical.thickness_mm + ' mm' : '—' }}<template v-if="current.mechanical?.thickness_source">（{{ current.mechanical.thickness_source }}）</template></dd>
                <dt>孔位来源</dt><dd>{{ current.mechanical?.mount_holes_source || '—' }}</dd>
              </dl>

              <p v-if="current.dimensions?.note" class="rv-text"><b>尺寸说明：</b>{{ current.dimensions.note }}</p>

              <template v-if="mechSource(current)">
                <div class="rv-subhead">机械来源</div>
                <p class="rv-text">
                  <b>{{ mechSource(current).name || '—' }}</b>
                  <span v-if="mechSource(current).checked_at" class="rv-date">核对 {{ fmtDate(mechSource(current).checked_at) }}</span>
                </p>
                <p v-if="mechSource(current).note" class="rv-text">{{ mechSource(current).note }}</p>
              </template>

              <div class="rv-subhead">安装孔（{{ current.mechanical?.mount_holes?.length ?? 0 }}）</div>
              <div v-if="current.mechanical?.mount_holes?.length" class="rv-table-wrap">
                <table class="rv-table">
                  <thead><tr><th>编号</th><th>x (mm)</th><th>y (mm)</th><th>d (mm)</th><th>位置来源</th></tr></thead>
                  <tbody>
                    <tr v-for="(h, i) in current.mechanical.mount_holes" :key="i">
                      <td>{{ h.label || 'M' + (i + 1) }}</td>
                      <td>{{ fmtNum(h.x) }}</td>
                      <td>{{ fmtNum(h.y) }}</td>
                      <td>{{ fmtNum(h.d) }}</td>
                      <td>{{ h.pos_source || '—' }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="rv-emptyline">
                {{ current.mechanical?.mount_holes_source === 'confirmed_none' ? '已确认无安装孔' : '未录入安装孔（如实物确实无孔，可忽略自动提示）' }}
              </p>

              <div class="rv-subhead">排针 / 脚孔</div>
              <template v-if="current.mechanical?.headers">
                <dl class="rv-kv compact">
                  <template v-for="[k, v] in headerSummary(current.mechanical.headers)" :key="k">
                    <dt>{{ k }}</dt><dd>{{ v }}</dd>
                  </template>
                </dl>
                <p v-if="current.mechanical.headers.note" class="rv-text">{{ current.mechanical.headers.note }}</p>
              </template>
              <p v-else class="rv-emptyline">无排针数据</p>

              <p v-if="current.interfaces?.mechanical?.note" class="rv-text">
                <b>机械说明：</b>{{ current.interfaces.mechanical.note }}
              </p>
              <p v-if="current.mechanical?.caveat" class="rv-caveat">
                <b>注意：</b>{{ current.mechanical.caveat }}
              </p>
            </section>

            <!-- 规格 -->
            <section class="rv-card">
              <h3>规格参数 <span class="rv-count">{{ current.specs?.length ?? 0 }} 条</span></h3>
              <div v-if="current.specs?.length" class="rv-table-wrap specs">
                <table class="rv-table">
                  <thead><tr><th>参数</th><th>值</th><th>来源</th><th>备注</th></tr></thead>
                  <tbody>
                    <tr v-for="(s, i) in current.specs" :key="s.key || i">
                      <td>{{ s.label || s.key }}</td>
                      <td><b>{{ fmtSpec(s) }}</b></td>
                      <td>{{ s.source || '—' }}<template v-if="s.verified_at"> · {{ fmtDate(s.verified_at) }}</template></td>
                      <td>{{ s.note || '' }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="rv-emptyline">没有规格参数条目</p>
            </section>
          </div>
        </div>
      </main>

      <div v-else class="rv-empty">
        <p>当前筛选下没有零件。</p>
        <button class="rv-btn" @click="filter.cat = ''; filter.verdict = 'all'; filter.q = ''; filter.onlyFlags = false">清空筛选</button>
      </div>
    </div>

    <!-- 汇总弹窗 -->
    <div v-if="summaryOpen" class="rv-modal" role="dialog" aria-modal="true" @click.self="summaryOpen = false">
      <div class="rv-modal-card">
        <div class="rv-modal-head">
          <b>核查汇总</b>
          <button class="rv-x" @click="summaryOpen = false">关闭 ✕</button>
        </div>
        <p class="rv-modal-sub">
          记录已保存在浏览器；本地服务运行时同步到 <code>data/reviews/latest.json</code>，豆包可直接读取。
          也可以复制下面这段文本粘贴到对话里。
        </p>
        <textarea ref="summaryEl" class="rv-summary" readonly :value="summaryText" rows="18"></textarea>
        <div class="rv-modal-actions">
          <button class="rv-primary" @click="copySummary">{{ copiedAt ? '已复制 ✓' : '复制汇总文本' }}</button>
          <button class="rv-btn" @click="downloadSummary">下载 Markdown</button>
          <button class="rv-btn" @click="downloadJson">导出 JSON</button>
          <span class="rv-modal-path" :class="saveState">
            {{ saveState === 'synced' ? '已同步：data/reviews/latest.json' : '仅浏览器本地保存（启动本地 serve 可同步文件）' }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>


<style scoped>
.review-page {
  max-width: 1520px;
  margin: 0 auto;
  padding: 4px 20px 64px;
}
.mono { font-family: var(--mono); }

/* 头部 */
.rv-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  padding-bottom: 14px;
}
.rv-kicker {
  margin: 0 0 5px;
  font: 10.5px/1 var(--mono);
  letter-spacing: .14em;
  color: var(--accent);
}
.rv-head h1 { margin: 0; font-size: 27px; line-height: 1.2; }
.rv-lede {
  margin: 7px 0 0;
  max-width: 760px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.65;
}
.rv-lede code {
  font: 11.5px var(--mono);
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--panel2);
  border: 1px solid var(--line);
  color: var(--text);
}
.rv-head-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rv-sync {
  font: 11px/1 var(--mono);
  color: var(--muted);
  padding: 6px 9px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel);
}
.rv-sync.synced { color: var(--ok); border-color: var(--tint-ok-line); background: var(--tint-ok); }
.rv-sync.saving { color: var(--warn); }
.rv-primary {
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--accent);
  border-radius: 7px;
  background: var(--accent);
  color: #1a0e05;
  font: 600 12.5px/1 var(--mono);
  cursor: pointer;
  transition: .14s;
}
.rv-primary:hover { filter: brightness(1.08); }
.rv-btn {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--btn-bg);
  color: var(--text);
  font: 12px/1 var(--mono);
  cursor: pointer;
}
.rv-btn:hover { border-color: var(--accent); color: var(--accent); }

/* 统计条 */
.rv-stats {
  display: flex;
  align-items: stretch;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 0 12px;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}
.rv-stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 82px;
  padding: 7px 11px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel);
  color: var(--muted);
  cursor: pointer;
  transition: .14s;
}
.rv-stat b { font: 600 17px/1 var(--mono); color: var(--text); }
.rv-stat span { font-size: 11.5px; }
.rv-stat:hover { border-color: var(--line-strong); }
.rv-stat.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent); }
.rv-stat.ok b { color: var(--ok); }
.rv-stat.bad b { color: var(--bad); }
.rv-stat.warn b { color: var(--warn); }
.rv-progress {
  margin-left: auto;
  min-width: 200px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  font: 11px/1 var(--mono);
  color: var(--dim);
}
.rv-progress-bar { height: 6px; border-radius: 99px; background: var(--panel2); border: 1px solid var(--line); overflow: hidden; }
.rv-progress-bar i { display: block; height: 100%; background: linear-gradient(90deg, var(--ok), var(--accent)); transition: width .2s; }

/* 筛选 */
.rv-filters {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 12px 0;
}
.rv-search-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  min-width: 280px;
  flex: 1 1 320px;
  max-width: 440px;
  padding: 0 10px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--dim);
}
.rv-search-wrap:focus-within { border-color: var(--accent); }
.rv-search {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit; font-size: 12.5px; line-height: 1.4;
}
.rv-clear { border: 0; background: transparent; color: var(--muted); font-size: 11px; cursor: pointer; }
.rv-cats { display: flex; gap: 5px; flex-wrap: wrap; flex: 2 1 420px; }
.rv-chip {
  padding: 6px 9px;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: var(--panel);
  color: var(--muted);
  font-size: 11.5px;
  cursor: pointer;
  transition: .14s;
}
.rv-chip:hover { color: var(--text); border-color: var(--line-strong); }
.rv-chip.on { border-color: var(--accent); color: var(--accent); background: var(--panel2); }
.rv-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); white-space: nowrap; cursor: pointer; }

/* 主体布局 */
.rv-layout { display: grid; grid-template-columns: 292px minmax(0, 1fr); gap: 16px; align-items: start; }
.rv-side {
  position: sticky;
  top: 10px;
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 20px);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
}
.rv-side-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 11px 13px;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
}
.rv-side-head span { font: 11px var(--mono); color: var(--dim); }
.rv-list { overflow: auto; padding: 5px; }
.rv-item {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: .12s;
}
.rv-item:hover { background: var(--raise); }
.rv-item.on { background: var(--panel2); border-color: var(--accent); }
.rv-dot {
  flex: none;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1px solid var(--line-strong);
  color: var(--dim);
  font: 11px/1 var(--mono);
}
.rv-item.v-pass .rv-dot { color: var(--ok); border-color: var(--ok); background: var(--tint-ok); }
.rv-item.v-issue .rv-dot { color: var(--bad); border-color: var(--bad); background: var(--tint-bad); }
.rv-item.v-unsure .rv-dot { color: var(--warn); border-color: var(--warn); background: var(--tint-warn); }
.rv-item-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.rv-item-main b { font-size: 12.5px; font-weight: 550; line-height: 1.35; }
.rv-item-main i { font: 10px/1.4 var(--mono); color: var(--dim); font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rv-item-meta { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
.rv-item-meta em { font: 9.5px/1 var(--mono); font-style: normal; padding: 2px 4px; border-radius: 3px; white-space: nowrap; }
.rv-item-meta .tag { color: var(--bad); background: var(--tint-bad); }
.rv-item-meta .flag { color: var(--warn); background: var(--tint-warn); }
.rv-list-empty { padding: 24px 12px; color: var(--dim); font-size: 12px; text-align: center; }

.rv-main { min-width: 0; }
.rv-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.rv-nav { display: flex; gap: 6px; }
.rv-nav button {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--panel);
  color: var(--muted);
  font: 11px/1 var(--mono);
  cursor: pointer;
}
.rv-nav button:hover:not(:disabled) { border-color: var(--accent); color: var(--text); }
.rv-nav button:disabled { opacity: .4; cursor: default; }
.rv-idx { font: 11px/1 var(--mono); color: var(--dim); }

.rv-title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.rv-title-main { min-width: 0; }
.rv-title-row h2 { margin: 0; font-size: 21px; line-height: 1.3; }
.rv-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.rv-badge {
  font: 10.5px/1 var(--mono);
  padding: 5px 7px;
  border-radius: 5px;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--muted);
}
.rv-badge.cat { color: var(--text); }
.rv-badge.ok { color: var(--ok); border-color: var(--tint-ok-line); background: var(--tint-ok); }
.rv-badge.warn { color: var(--warn); border-color: var(--tint-warn-line); background: var(--tint-warn); }
.rv-badge.bad { color: var(--bad); border-color: var(--tint-bad-line); background: var(--tint-bad); }
.rv-title-links { flex: none; }
.rv-link {
  display: inline-block;
  padding: 7px 10px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--btn-bg);
  color: var(--text);
  text-decoration: none;
  font: 11.5px/1 var(--mono);
}
.rv-link:hover { border-color: var(--accent); color: var(--accent); }

.rv-autochk {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--tint-warn-line);
  border-radius: 7px;
  background: var(--tint-warn);
}
.rv-autochk.ok { border-color: var(--tint-ok-line); background: var(--tint-ok); }
.rv-autochk-label { font: 600 10.5px/1 var(--mono); color: var(--warn); margin-right: 2px; }
.rv-autochk.ok .rv-autochk-label { color: var(--ok); }
.rv-okchip { font-size: 12px; color: var(--ok); }
.rv-flagchip {
  font-size: 11px;
  padding: 3px 7px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--warn) 16%, transparent);
  color: var(--warn);
  border: 1px solid var(--tint-warn-line);
}
.rv-autochk-hint { margin-left: auto; font-size: 10.5px; color: var(--dim); }

/* 打标签区 */
.rv-review {
  margin: 10px 0 12px;
  padding: 10px 12px;
  display: grid;
  gap: 9px;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 10px;
}
.rv-verdicts, .rv-tags { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.rv-label { font: 10.5px/1 var(--mono); color: var(--dim); width: 54px; flex: none; }
.rv-vbtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--btn-bg);
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
  transition: .12s;
}
.rv-vbtn i { font-style: normal; font-family: var(--mono); font-weight: 700; }
.rv-vbtn:hover { border-color: var(--line-strong); color: var(--text); }
.rv-vbtn.pass.on { color: var(--ok); border-color: var(--ok); background: var(--tint-ok); }
.rv-vbtn.issue.on { color: var(--bad); border-color: var(--bad); background: var(--tint-bad); }
.rv-vbtn.unsure.on { color: var(--warn); border-color: var(--warn); background: var(--tint-warn); }
.rv-reset {
  border: 0;
  background: transparent;
  color: var(--dim);
  font-size: 11px;
  text-decoration: underline;
  cursor: pointer;
}
.rv-reset:hover { color: var(--bad); }
.rv-keys { margin-left: auto; font: 10px/1.4 var(--mono); color: var(--dim); }
.rv-tag {
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 99px;
  background: var(--panel2);
  color: var(--muted);
  font-size: 11.5px;
  cursor: pointer;
  transition: .12s;
}
.rv-tag:hover { border-color: var(--line-strong); color: var(--text); }
.rv-tag.on { color: var(--bad); border-color: var(--bad); background: var(--tint-bad); }
.rv-note {
  width: 100%;
  min-height: 48px;
  resize: vertical;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--deep);
  color: var(--text);
  font-family: inherit; font-size: 12.5px; line-height: 1.5;
  outline: 0;
}
.rv-note:focus { border-color: var(--accent); }

/* 信息 + 预览 */
.rv-previews {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  align-items: stretch;
}
.rv-pcard {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
}
.rv-phead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  background: var(--panel2);
  border-bottom: 1px solid var(--line);
  font: 12px/1 var(--mono);
}
.rv-phead b { color: var(--text); font-weight: 600; white-space: nowrap; }
.rv-phead span { color: var(--dim); font-size: 10.5px; white-space: nowrap; }
.rv-phead-r { display: flex; align-items: center; gap: 5px; min-width: 0; }
.rv-rot {
  width: 24px;
  height: 24px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: var(--panel);
  color: var(--muted);
  font: 13px/1 var(--mono);
  cursor: pointer;
}
.rv-rot:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); }
.rv-rot:disabled { opacity: .35; cursor: default; }
.rv-rot.deg { width: auto; padding: 0 5px; font-size: 10px; color: var(--accent); border-color: var(--tint-ok-line); }
.rv-pcard .rv-pane { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.rv-preview-hint {
  margin: 9px 0 12px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--dim);
}
.rv-info-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
}
.rv-info-col { display: grid; gap: 12px; min-width: 0; }
.rv-card {
  padding: 12px 14px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.rv-card h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--line2);
  font-size: 12.5px;
  font-weight: 600;
}
.rv-h3-state { font: 10px/1 var(--mono); padding: 3px 5px; border-radius: 4px; border: 1px solid var(--line); }
.rv-h3-state.ok { color: var(--ok); border-color: var(--tint-ok-line); background: var(--tint-ok); }
.rv-h3-state.warn { color: var(--warn); border-color: var(--tint-warn-line); background: var(--tint-warn); }
.rv-h3-state.bad { color: var(--bad); border-color: var(--tint-bad-line); background: var(--tint-bad); }
.rv-count { margin-left: auto; font: 10.5px var(--mono); color: var(--dim); font-weight: 400; }
.rv-kv {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr);
  gap: 4px 10px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
}
.rv-kv.compact { grid-template-columns: 68px minmax(0, 1fr); font-size: 12px; }
.rv-kv dt { color: var(--dim); font: 11px/1.65 var(--mono); }
.rv-kv dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.rv-text { margin: 7px 0 0; font-size: 12px; line-height: 1.65; color: var(--muted); white-space: pre-wrap; }
.rv-text b { color: var(--text); font-weight: 550; }
.rv-date { margin-left: 7px; font: 10px var(--mono); color: var(--dim); }
.rv-subhead { margin: 11px 0 4px; font: 10.5px/1 var(--mono); color: var(--accent); letter-spacing: .04em; }
.rv-emptyline { margin: 5px 0 0; font-size: 12px; color: var(--dim); }
.rv-caveat {
  margin: 9px 0 0;
  padding: 8px 10px;
  border-left: 2px solid var(--warn);
  border-radius: 0 6px 6px 0;
  background: var(--tint-warn);
  color: var(--text);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
}
.rv-table-wrap { max-height: 260px; overflow: auto; border: 1px solid var(--line2); border-radius: 6px; }
.rv-table-wrap.pins { max-height: 380px; }
.rv-table-wrap.specs { max-height: 300px; }
.rv-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.rv-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 6px 7px;
  text-align: left;
  background: var(--th-bg);
  border-bottom: 1px solid var(--line);
  font: 10px/1.3 var(--mono);
  color: var(--dim);
  white-space: nowrap;
}
.rv-table td { padding: 6px 7px; border-bottom: 1px solid var(--line2); vertical-align: top; line-height: 1.5; }
.rv-table tr:last-child td { border-bottom: 0; }
.rv-table td b { font-weight: 550; }

/* 三图同屏（引脚图 / 实拍 / 3D） */
.rv-svgbox {
  height: 320px;
  display: flex;
  align-items: stretch;
  justify-content: center;
  padding: 10px;
  background: var(--svg-bg);
  overflow: hidden;
}
.rv-svgbox :deep(.board-svg) { width: 100%; height: 100%; max-width: 100%; max-height: 100%; display: flex; align-items: center; justify-content: center; }
.rv-svgbox :deep(.board-svg > svg) { width: 100%; height: 100%; max-width: 100%; max-height: 100%; }
.rv-photomain {
  height: 252px;
  flex: 1 1 252px;
  min-height: 252px;
  display: block;
  background: var(--deep);
  overflow: hidden;
}
.rv-photomain img { max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; display: block; }
.rv-thumbs { display: flex; gap: 6px; padding: 8px 10px 0; flex-wrap: wrap; }
.rv-thumbs button {
  width: 52px;
  height: 38px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: var(--deep);
  overflow: hidden;
  cursor: pointer;
}
.rv-thumbs button.on { border-color: var(--accent); }
.rv-thumbs img { width: 100%; height: 100%; object-fit: cover; display: block; }
.rv-cap { margin: 0; padding: 8px 12px 10px; min-height: 39px; font: 10.5px/1.6 var(--mono); color: var(--muted); white-space: pre-wrap; border-top: 1px solid var(--line2); }
.rv-3dbox :deep(.model-panel) { border: 0; border-radius: 0; background: transparent; display: flex; flex-direction: column; flex: 1; }
.rv-3dbox :deep(.model-panel > .panel-head) { display: none; }
.rv-3dbox :deep(.model-holder) { height: 320px; flex: 1; }
.rv-3dbox :deep(.mv-views) { transform: scale(.88); transform-origin: top left; }
.rv-3dbox :deep(.mv-legend) { transform: scale(.9); transform-origin: top left; }
.rv-3dbox :deep(.mv-tools) { transform: scale(.9); transform-origin: bottom right; }
.rv-missing { display: flex; align-items: center; justify-content: center; min-height: 300px; padding: 20px; color: var(--dim); font-size: 12px; flex: 1; }

.rv-empty { padding: 60px 20px; text-align: center; color: var(--muted); }
.rv-empty p { margin: 0 0 12px; }

/* 汇总弹窗 */
.rv-modal {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, .62);
  backdrop-filter: blur(4px);
}
.rv-modal-card {
  width: min(860px, 100%);
  max-height: 92vh;
  display: flex;
  flex-direction: column;
  padding: 16px;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, .45);
}
.rv-modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; font-size: 14px; }
.rv-x { border: 0; background: transparent; color: var(--muted); font-size: 12px; cursor: pointer; }
.rv-x:hover { color: var(--text); }
.rv-modal-sub { margin: 0 0 10px; font-size: 12px; color: var(--muted); line-height: 1.65; }
.rv-modal-sub code { font: 11px var(--mono); color: var(--text); }
.rv-summary {
  width: 100%;
  min-height: 320px;
  flex: 1;
  resize: vertical;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--deep);
  color: var(--text);
  font: 12px/1.65 var(--mono);
  outline: 0;
}
.rv-modal-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.rv-modal-path { margin-left: auto; font: 10.5px var(--mono); color: var(--dim); }
.rv-modal-path.synced { color: var(--ok); }

@media (max-width: 1280px) {
  .rv-previews { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .rv-info-grid { grid-template-columns: 1fr; }
}
@media (max-width: 1180px) {
  .rv-layout { grid-template-columns: 250px minmax(0, 1fr); }
  .rv-previews { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rv-pcard:nth-child(3) { grid-column: 1 / -1; }
  .rv-3dbox :deep(.model-holder) { height: 380px; }
}
@media (max-width: 1000px) {
  .rv-previews { grid-template-columns: 1fr; }
  .rv-svgbox { height: 360px; }
  .rv-photomain { height: 300px; }
  .rv-3dbox :deep(.model-holder) { height: 360px; }
}
@media (max-width: 860px) {
  .review-page { padding: 4px 12px 50px; }
  .rv-layout { grid-template-columns: 1fr; }
  .rv-side { position: static; max-height: 300px; }
  .rv-progress { margin-left: 0; width: 100%; }
  .rv-keys { display: none; }
  .rv-autochk-hint { margin-left: 0; width: 100%; }
}
</style>