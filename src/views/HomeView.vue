<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { allIndexed, searchParts } from '../data/search.js'
import { CATEGORIES } from '../data/categories.js'
import { statusLabel } from '../data/status.js'
import { coverOf } from '../data/covers.js'
import { site } from '../data/site.js'

const route = useRoute()
const router = useRouter()

const q = ref('')
/**
 * 分类选中态走 URL：
 *  - 新地址：/<cat>/（可被收录的静态分类页，链接也能直接分享）
 *  - 老地址：/?cat=<cat> 继续兼容
 */
const catFromRoute = () => {
  const p = route.params.cat
  if (typeof p === 'string' && p) return p
  return typeof route.query.cat === 'string' ? route.query.cat : ''
}
const cat = ref(catFromRoute())
const inputEl = ref(null)

watch([() => route.params.cat, () => route.query.cat], () => {
  cat.value = catFromRoute()
})

/** 清掉分类回到全部（分类宫格本身是 RouterLink，不必走这里） */
function pick(key) {
  cat.value = key
  router.replace(key ? `/${key}/` : '/')
}

/** 分类宫格：只列真有零件的分类，每格拿这一类的第一张实物照当封面 */
const cats = computed(() =>
  CATEGORIES.map((c) => {
    const list = allIndexed.filter((r) => r.cat === c.key)
    const first = list.find((r) => coverOf(r.path)) ?? list[0]
    return {
      ...c,
      count: list.length,
      cover: first ? coverOf(first.path) : '',
      sample: first?.name ?? '',
    }
  }).filter((c) => c.count > 0)
)

const activeCat = computed(() => cats.value.find((c) => c.key === cat.value) ?? null)

const results = computed(() => searchParts(q.value, { cat: cat.value }))

const stats = computed(() => ({
  total: allIndexed.length,
  pins: allIndexed.filter((r) => r.pins > 0).length,
  // 每件都有 3D，写"40 有 3D"等于没说；真正要区分的是"哪几件能照着画壳打孔"
  solid: allIndexed.filter((r) => r.grade === 'surveyed' || r.grade === 'cad').length,
  // 有排针/安装孔的件才算"能照着它画壳打孔"，和前一项的尺寸精度是两回事
  holes: allIndexed.filter((r) => (r.holes ?? 0) > 0).length,
  cats: cats.value.length,
}))

const trimmed = computed(() => q.value.trim())
const issueUrl = computed(() => {
  if (!site.repo) return ''
  const title = encodeURIComponent(`[零件请求] ${trimmed.value || '未命名'}`)
  const body = encodeURIComponent(
    `想找的零件：${trimmed.value || ''}\n\n用途 / 为什么需要它：\n\n已知的参数或链接：\n`
  )
  return `${site.repo}/issues/new?title=${title}&body=${body}`
})

/** "/" 聚焦搜索，Esc 清空 —— 键盘党不用摸鼠标 */
function onKey(e) {
  const tag = (e.target?.tagName ?? '').toLowerCase()
  const typing = tag === 'input' || tag === 'textarea'
  if (e.key === '/' && !typing) {
    e.preventDefault()
    inputEl.value?.focus()
  } else if (e.key === 'Escape' && typing) {
    q.value = ''
    inputEl.value?.blur()
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="home">
    <section class="home-hero">
      <p class="kicker">DIY PARTS LIBRARY</p>
      <h1>零件库</h1>
      <p class="lede">
        自己做小东西会用到的零件，都摊在这儿。<br />
        每件都有实物正反面、能下载的 3D、逐脚说明和参考价 —— 接线前、画壳前、下单前，先看一眼。
      </p>

      <div class="stat-row">
        <div class="stat"><b>{{ stats.total }}</b><span>已入库</span></div>
        <div class="stat"><b>{{ stats.pins }}</b><span>有引脚图</span></div>
        <div class="stat"><b>{{ stats.solid }}</b><span>尺寸可信</span></div>
        <div class="stat" title="有排针网格或安装孔坐标；排针孔多按节距推算，精度见各件机械面板">
          <b>{{ stats.holes }}</b><span>有孔位数据</span>
        </div>
        <div class="stat"><b>{{ stats.cats }}</b><span>分类</span></div>
      </div>
    </section>

    <div class="search-bar">
      <span class="search-ic">⌕</span>
      <input
        ref="inputEl"
        v-model="q"
        type="search"
        autocomplete="off"
        spellcheck="false"
        placeholder="搜型号 / 名称 / 拼音 —— esp32、迷你板、kaifaban、kfb 都行"
      />
      <button v-if="q" class="search-clear" @click="q = ''">清除</button>
      <kbd v-else class="search-kbd">/</kbd>
    </div>

    <!-- 分类宫格：每格一张实物小图，比一排纯文字 chip 好认得多 -->
    <nav class="cat-grid" aria-label="按分类浏览">
      <RouterLink to="/" class="cat-tile" :class="{ on: cat === '' }">
        <div class="tile-img tile-all">
          <span>{{ allIndexed.length }}</span>
        </div>
        <div class="tile-foot"><b>全部</b><i>{{ allIndexed.length }}</i></div>
      </RouterLink>
      <RouterLink
        v-for="c in cats"
        :key="c.key"
        :to="`/${c.key}/`"
        class="cat-tile"
        :class="{ on: cat === c.key }"
        :title="c.sample ? `例如：${c.sample}` : c.label"
      >
        <div class="tile-img" :class="{ empty: !c.cover }">
          <img v-if="c.cover" :src="c.cover" :alt="c.label" loading="lazy" />
          <span v-else>{{ c.label.slice(0, 1) }}</span>
        </div>
        <div class="tile-foot"><b>{{ c.label }}</b><i>{{ c.count }}</i></div>
      </RouterLink>
    </nav>

    <div class="result-line">
      <span v-if="trimmed">
        「{{ trimmed }}」<template v-if="activeCat"> 在「{{ activeCat.label }}」里</template> 命中
        <b>{{ results.length }}</b> 件
      </span>
      <span v-else-if="activeCat">
        「{{ activeCat.label }}」共 <b>{{ results.length }}</b> 件　
        <button class="linkish inline" @click="pick('')">看全部</button>
      </span>
      <span v-else>共 <b>{{ results.length }}</b> 件，按分类排列</span>
    </div>

    <div v-if="results.length" class="cards">
      <RouterLink v-for="r in results" :key="r.id" :to="r.path" class="card">
        <div class="card-cover" :class="{ empty: !coverOf(r.path) }">
          <img v-if="coverOf(r.path)" :src="coverOf(r.path)" :alt="r.name" loading="lazy" />
          <span v-else class="cover-ph">无实拍</span>
        </div>

        <div class="card-top">
          <span class="card-cat">{{ r.catLabel }}</span>
          <span class="card-status" :class="'st-' + r.status">{{ statusLabel(r.status) }}</span>
        </div>

        <h3>{{ r.name }}</h3>
        <p v-if="r.aliases.length" class="card-alias">
          {{ r.aliases.slice(0, 2).join(' · ') }}
        </p>

        <div class="card-tags">
          <span v-for="t in r.tags.slice(0, 4)" :key="t">{{ t }}</span>
        </div>

        <div class="card-foot">
          <span v-if="r.pins">{{ r.pins }} 脚</span>
          <span v-if="r.has3d">3D</span>
          <span v-if="r.grade === 'surveyed' || r.grade === 'cad'" class="cad-mark" title="这个模型是按图纸/厂商 3D 建的，可以照着画壳打孔">图纸级</span>
          <span v-if="r.photos">{{ r.photos }} 张实拍</span>
          <span class="go">→</span>
        </div>
      </RouterLink>
    </div>

    <div v-else class="empty">
      <p class="empty-title">没有这件</p>
      <p class="empty-sub">
        <template v-if="activeCat && !trimmed">
          「{{ activeCat.label }}」里还没有零件。点上面的「全部」看别的。
        </template>
        <template v-else>
          库里还没有「{{ trimmed }}」。缺的零件可以直接提 issue，写清型号和用途就会排进来。
        </template>
      </p>
      <a v-if="issueUrl" class="cta" :href="issueUrl" target="_blank" rel="noopener">提 issue 要这个零件 →</a>
      <button v-else class="cta" disabled title="在 src/data/site.js 填入仓库地址后可用">
        提 issue（待填仓库地址）
      </button>
    </div>
  </div>
</template>
