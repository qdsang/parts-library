<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { parts, findPartByDir } from '../data/index.js'
import { mountText } from '../data/labels.js'
import { catLabel } from '../data/categories.js'
import { statusLabel } from '../data/status.js'

import PhotoGallery from '../components/PhotoGallery.vue'
import PinBoard from '../components/PinBoard.vue'
import PinTable from '../components/PinTable.vue'
import SpecTable from '../components/SpecTable.vue'
import ModelViewer from '../components/ModelViewer.vue'
import StockPanel from '../components/StockPanel.vue'
import PricePanel from '../components/PricePanel.vue'
import WiringGuide from '../components/WiringGuide.vue'
import ConflictsAndSources from '../components/ConflictsAndSources.vue'
import InterfacePanel from '../components/InterfacePanel.vue'
import MechanicalPanel from '../components/MechanicalPanel.vue'

const props = defineProps({
  cat: { type: String, default: '' },
  slug: { type: String, default: '' },
})

const part = computed(() => findPartByDir(`${props.cat}/${props.slug}`))

/** 引脚图和表格共享的悬停状态 */
const activePin = ref(null)

const pins = computed(() => part.value?.pinmap?.pins ?? [])
const hasPinout = computed(() => !!part.value?.pinmap && pins.value.length > 0)

const pinmapWarn = computed(() => {
  const pm = part.value?.pinmap
  if (!pm || pm.verified !== false) return ''
  return pm.verified_note || '引脚示意图尚未核对'
})

const mount = computed(() => mountText(part.value ?? {}))

/** 头部一句话：只讲当前档案的可信度，不堆砌宣传词 */
const statusHint = computed(() => (part.value?.status === 'draft' ? '字段未全部核对。' : ''))

const multi = computed(() => parts.length > 1)

/** 同分类的其它零件，页脚做"顺路看看" */
const siblings = computed(() =>
  parts.filter((p) => p.category === part.value?.category && p.id !== part.value?.id).slice(0, 4)
)

const el = computed(() => part.value?.interfaces?.electrical ?? {})

const sizeText = computed(() => {
  const d = part.value?.dimensions ?? {}
  if (!d.length) return ''
  return `${d.length} × ${d.width} × ${d.height} mm`
})

const downloads = computed(() => {
  const p = part.value
  if (!p) return []
  return [
    p.glbUrl && { label: 'GLB', href: p.glbUrl, tip: '3D 模型，Blender / 切片软件都能开' },
    p.dxfUrl && { label: 'DXF', href: p.dxfUrl, tip: '工装用二维轮廓，可直接进 CAD 画壳' },
    p.stepUrl && { label: 'STEP', href: p.stepUrl, tip: '厂商原始三维，能拿来做结构干涉' },
  ].filter(Boolean)
})

/**
 * 3D 的精度等级：机械数据是否够开工装。
 * 摆在标题旁边，是为了让人一眼看出"这块模型能信到什么程度"。
 */
const mechGrade = computed(() => {
  const m = part.value?.mechanical
  if (!m) return { text: '只看样子', cls: 'mech-none', tip: '没有孔位数据，别拿去开工装' }
  if (m.grade === 'surveyed')
    return { text: '尺寸可信', cls: 'mech-ok', tip: '板框和孔位来自机械尺寸图，可以画壳打孔' }
  // 厂商 3D 图纸直读：模型本体是真的（开孔、USB 口都是从图纸切出来的），
  // 但排针孔坐标有没有采进来是另一件事，所以徽标只承诺"外形可信"。
  if (m.grade === 'cad')
    return {
      text: m.mount_holes_source === 'unmeasured' ? '外形可信 · 孔位待核' : '外形可信',
      cls: 'mech-cad',
      tip: '外形和开孔按厂商图纸；孔位坐标还没逐个数过',
    }
  return { text: '只看样子', cls: 'mech-none', tip: '孔位还没核，别拿去开工装' }
})

/* ------------------------------------------------------------------
 * 区块导航：按"动手顺序"排，不按数据文件顺序
 * ------------------------------------------------------------------ */
const sections = computed(() => {
  const p = part.value
  const out = [{ id: 'appearance', label: '外观' }]
  if (hasPinout.value) out.push({ id: 'pinout', label: '怎么接' })
  out.push({ id: 'mech', label: '怎么装' })
  out.push({ id: 'specs', label: '参数' })
  if (p?.price_summary || p?.stock) out.push({ id: 'buy', label: '价格与库存' })
  if (p?.id === 'mcu-esp32-s3-super-mini') out.push({ id: 'wiring', label: '接线实例' })
  out.push({ id: 'data', label: '资料与存疑' })
  return out
})
const activeSection = ref('appearance')

let io = null

function observe() {
  io?.disconnect()
  if (typeof IntersectionObserver === 'undefined') return
  const els = sections.value.map((s) => document.getElementById(s.id)).filter(Boolean)
  io = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting)
      if (!visible.length) return
      visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      activeSection.value = visible[0].target.id
    },
    { rootMargin: '-72px 0px -55% 0px' }
  )
  els.forEach((e) => io.observe(e))
}

/**
 * 区块跳转用脚本滚，不用 <a href="#id">。
 * hash 路由下 #id 会被当成一条新路由，直接跳到首页去。
 */
function jump(id) {
  const e = document.getElementById(id)
  if (!e) return
  const top = e.getBoundingClientRect().top + window.scrollY - 72
  window.scrollTo({ top, behavior: 'auto' })
  activeSection.value = id
}

onMounted(observe)
onUnmounted(() => io?.disconnect())
watch(
  () => sections.value.map((s) => s.id).join(),
  () => setTimeout(observe, 0)
)
</script>

<template>
  <div v-if="!part" class="boot-err">
    <b>没有这件零件</b><br />
    路径 <code>{{ cat }}/{{ slug }}</code> 在库里找不到。<br />
    <RouterLink to="/" class="linkish">← 回零件索引</RouterLink>
  </div>

  <template v-else>
    <!-- 零件头：叫什么、干什么用、能信到什么程度 -->
    <header class="part-head">
      <div class="crumbs">
        <RouterLink :to="{ path: '/', query: {} }" class="crumb-home">全部零件</RouterLink>
        <span class="sep">/</span>
        <RouterLink :to="`/${part.category}/`" class="crumb-cat">
          {{ catLabel(part.category) }}
        </RouterLink>
        <span class="sep">/</span>
        <b>{{ part.name }}</b>
      </div>

      <div class="hero-row">
        <h1>{{ part.name }}</h1>
        <span v-if="part.aliases?.length" class="alias-line">
          也叫 {{ part.aliases.slice(0, 3).join(' · ') }}
        </span>
        <div class="head-actions">
          <a
            v-for="d in downloads"
            :key="d.label"
            class="head-dl"
            :href="d.href"
            :title="d.tip"
            download
            >{{ d.label }}</a
          >
          <select v-if="multi" class="part-switch" @change="$router.push(`/${$event.target.value}`)">
            <option v-for="p in parts" :key="p.id" :value="p.dir" :selected="p.dir === part.dir">
              {{ p.name }}
            </option>
          </select>
        </div>
      </div>

      <div class="head-meta">
        <div class="badges">
          <span class="badge" :class="part.status">{{ statusLabel(part.status) }}</span>
          <span v-if="el.logic_voltage != null" class="badge">{{ el.logic_voltage }}V 逻辑</span>
          <span v-if="pinCount > 0" class="badge">{{ pinCount }} 脚</span>
          <span v-if="sizeText" class="badge">{{ sizeText }}</span>
          <span class="badge" :class="mechGrade.cls" :title="mechGrade.tip">{{ mechGrade.text }}</span>
        </div>
        <p class="sub" :title="part.identity?.note || ''">
          {{ part.identity?.note?.trim().split('\n')[0] }}
          <template v-if="statusHint"> {{ statusHint }}</template>
        </p>
      </div>
    </header>

    <!-- 区块导航 -->
    <nav class="section-nav">
      <a
        v-for="s in sections"
        :key="s.id"
        :class="{ on: activeSection === s.id }"
        @click.prevent="jump(s.id)"
        >{{ s.label }}</a
      >
    </nav>

    <!-- 外观：实物照片 + 3D 模型并排同屏 -->
    <div id="appearance" class="part-top section">
      <div class="media-grid">
        <PhotoGallery :item="part" />
        <ModelViewer
          :src="part.glbUrl"
          :step-src="part.stepUrl ?? ''"
          :model-status="part.model?.status ?? ''"
          :dimensions="part.dimensions ?? {}"
          :mech="part.mechanical ?? null"
          :pins="pins"
          :active-pin="activePin"
          :name="part.id"
          @hover-pin="activePin = $event"
        />
      </div>
    </div>

    <!-- 怎么接：表格是主入口，示意图默认收起。
         3D 的脚标已经能回答"哪个脚在板子哪一侧"，示意图只在要看清丝印顺序时才需要展开。 -->
    <div v-if="hasPinout" id="pinout" class="section">
      <PinTable :pins="pins" :activePin="activePin" :extraCount="part.pinmap?.extra_pins?.length ?? 0" @hover="activePin = $event" />
      <details class="pin-fold">
        <summary>
          <span>引脚示意图</span>
          <small>和 3D 脚标同一份数据，想看丝印顺序时展开</small>
        </summary>
        <PinBoard
          :svg="part.svg"
          :warn="pinmapWarn"
          :activePin="activePin"
          @hover="activePin = $event"
        />
      </details>
    </div>

    <!-- 怎么装 -->
    <div id="mech" class="section"><MechanicalPanel :part="part" /></div>

    <!-- 参数：规格 + 接口 -->
    <div id="specs" class="grid2 section">
      <SpecTable :specs="part.specs ?? []" />
      <InterfacePanel :part="part" />
    </div>

    <!-- 价格与库存 -->
    <div v-if="part.price_summary || part.stock" id="buy" class="grid2 section">
      <PricePanel v-if="part.price_summary" :price="part.price_summary ?? {}" :offers="part.offers ?? []" />
      <StockPanel
        :dimensions="part.dimensions ?? {}"
        :stock="part.stock ?? {}"
        :model="part.model ?? {}"
        :mount="mount"
      />
    </div>

    <div v-if="part.id === 'mcu-esp32-s3-super-mini'" id="wiring" class="section"><WiringGuide /></div>

    <!-- 资料：冲突与来源 -->
    <div id="data" class="section">
      <ConflictsAndSources :conflicts="part.conflicts ?? []" :resources="part.resources ?? []" />
    </div>

    <div v-if="siblings.length" class="siblings">
      <div class="siblings-head">同类零件</div>
      <RouterLink v-for="p in siblings" :key="p.id" :to="`/${p.dir}/`" class="sibling">
        {{ p.name }}
      </RouterLink>
    </div>
  </template>
</template>
