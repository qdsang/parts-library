<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { parts, stats } from '../data/index.js'
import { CATEGORIES } from '../data/categories.js'

const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')
const apiIndex = `${base}api/parts-index.json`
const apiParts = `${base}api/parts.json`
const apiManifest = `${base}api/index.json`
const llms = `${base}llms.txt`

const solidCount = parts.filter((p) => ['surveyed', 'cad'].includes(p.mechanical?.grade)).length
const catRows = CATEGORIES.map((c) => ({
  ...c,
  count: parts.filter((p) => p.category === c.key).length,
})).filter((c) => c.count > 0)

const endpoints = [
  {
    href: llms,
    path: 'llms.txt',
    title: 'AI 入口摘要',
    desc: '一段 Markdown 说明 + 分类和零件目录，适合先喂给模型建立索引。',
  },
  {
    href: apiIndex,
    path: 'api/parts-index.json',
    title: '轻量零件索引',
    desc: '型号、别名、标签、分类、引脚数、3D/孔位/尺寸可信度与详情路径，适合检索和选型。',
  },
  {
    href: apiParts,
    path: 'api/parts.json',
    title: '全量结构化数据',
    desc: '全部零件的规格、接口、引脚定义、尺寸、机械数据、价格参考与来源说明。',
  },
  {
    href: apiManifest,
    path: 'api/index.json',
    title: '数据接口清单',
    desc: '接口版本、生成时间、统计信息、路径约定和单件 JSON 的地址模板。',
  },
]

const steps = [
  {
    n: '01',
    title: '先检索，不要凭记忆猜型号',
    body: '读取 parts-index.json，按型号、中文别名、标签、分类匹配，拿到零件路径。索引里的 path 已经是新规则：/分类/零件名。',
  },
  {
    n: '02',
    title: '再读单件结构化数据',
    body: '用 /api/parts/<分类>/<零件>.json 取完整数据；也可以直接读详情页 HTML（已做服务端预渲染，不跑 JS 也有正文）。',
  },
  {
    n: '03',
    title: '按字段回答并给出处',
    body: '引脚看 pinmap.pins，电平看 interfaces.electrical，尺寸/孔位看 dimensions 与 mechanical；引用 canonical 页面链接，缺失字段明确说“库里没有”。',
  },
]

const fields = [
  ['url', '该零件的规范页面地址；回答里优先引用它', '/motor/sg90-servo/'],
  ['specs[]', '参数条目；每项带 source（official / community 等）与 verified_at', 'voltage / torque / current'],
  ['interfaces.electrical', '逻辑电平、输入电压、5V 耐受、电流与接口备注', 'logic_voltage、input_voltage、five_v_tolerant'],
  ['pinmap.pins[]', '引脚定义：丝印、功能、置信度；pinmap.verified 表示是否已核', 'gnd / vcc / sig、functions'],
  ['dimensions', '长×宽×高、重量、包围盒容差与尺寸口径说明', 'length、width、height、note'],
  ['mechanical', '板框/安装孔/排针网格/机械精度等级与来源', 'grade、mount_holes、source'],
  ['capabilities', '模块具备的能力与参数（如 I2C、PWM、ADC）', '按零件而变'],
  ['price_summary', '参考价格区间与典型价，注明是参考不是实时报价', 'range、typical、note'],
]

const recipes = [
  ['选型与替代料', '按供电、逻辑电平、接口（I2C/SPI/UART/PWM）、尺寸和价格做筛选，给出 2–3 个候选与取舍。'],
  ['引脚与电平核对', '读取引脚表和电气接口，判断能否直连 3.3V MCU，是否需要电平转换、分压或独立供电。'],
  ['接线与冲突检查', '对照引脚复用和接口说明检查冲突；需要图形化布线时可让用户打开连线草图页。'],
  ['结构与开孔', '按 mechanical.grade 说明可信程度：surveyed / cad 可参考画壳，approximate 只能看大概。'],
  ['项目 BOM 与教程', '从索引里选主控、传感器、驱动、电源和结构件，输出带页面链接的清单，不编造库外参数。'],
]

const promptText = computed(
  () => `你是电子硬件与嵌入式助手。请只依据「零件库」的数据回答，不要凭记忆补引脚或参数。

站点根：${base}
入口文件：${llms}
零件索引：${apiIndex}
全量数据：${apiParts}
单件数据模板：${base}api/parts/<分类>/<零件目录>.json

工作步骤：
1. 先在零件索引中按型号、别名、标签或分类找到目标零件，记下它的 path 和 api。
2. 读取该零件的 JSON 或已预渲染的详情页 HTML，核对 specs、interfaces.electrical、pinmap.pins、dimensions 与 mechanical。
3. 回答接线时逐脚列出：引脚名 → 对方引脚，并注明电平、是否需要共地/独立供电/电平转换。
4. 回答尺寸和开孔时先说明 mechanical.grade：surveyed（尺寸图）、cad（厂商 3D）或 approximate（近似）；紧配结构提醒用户用实物或卡尺复核。
5. 每个关键结论附上零件页链接；库里没有的字段直接说“未收录/待核”，不要猜。
6. 价格只是参考区间，不是实时售价。`
)

const copied = ref(false)
async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(promptText.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 1600)
  } catch {
    copied.value = false
  }
}
</script>

<template>
  <div class="ai-page">
    <header class="ai-hero">
      <p class="kicker">FOR AI AGENTS · PARTS LIBRARY</p>
      <h1>让 AI 会用这个零件库</h1>
      <p class="lede">
        这里不是给爬虫看的噱头页，而是一份给 AI 助手的使用说明：怎么检索、读哪些字段、哪些能直接拿来画壳打孔、哪些只能当参考，以及怎么把出处交给用户。
      </p>
      <div class="ai-stats">
        <div><b>{{ parts.length }}</b><span>零件</span></div>
        <div><b>{{ catRows.length }}</b><span>分类</span></div>
        <div><b>{{ stats.withPinmap }}</b><span>有引脚图</span></div>
        <div><b>{{ stats.withModel }}</b><span>有 3D 模型</span></div>
        <div><b>{{ solidCount }}</b><span>尺寸可信</span></div>
      </div>
      <div class="ai-actions">
        <a :href="llms" class="ai-btn main" target="_blank" rel="noopener">打开 llms.txt</a>
        <a :href="apiIndex" class="ai-btn" target="_blank" rel="noopener">看零件索引 JSON</a>
        <RouterLink to="/" class="ai-btn">回零件库</RouterLink>
      </div>
    </header>

    <section class="ai-section">
      <h2>三步用法</h2>
      <div class="ai-steps">
        <article v-for="s in steps" :key="s.n" class="ai-card step">
          <span class="ai-num">{{ s.n }}</span>
          <h3>{{ s.title }}</h3>
          <p>{{ s.body }}</p>
        </article>
      </div>
    </section>

    <section class="ai-section">
      <h2>可机读入口</h2>
      <p class="ai-sub">
        所有地址都是静态文件，不依赖接口鉴权；部署在 GitHub Pages 子路径时，在路径前加上仓库子路径即可。
      </p>
      <div class="ai-endpoints">
        <a v-for="e in endpoints" :key="e.path" :href="e.href" class="ai-card endpoint" target="_blank" rel="noopener">
          <code>{{ e.path }}</code>
          <h3>{{ e.title }}</h3>
          <p>{{ e.desc }}</p>
        </a>
      </div>
    </section>

    <section class="ai-section">
      <h2>URL 约定</h2>
      <p class="ai-sub">已去掉旧版 <code>/c/</code>、<code>/p/</code> 前缀，分类名和零件目录直接就是路径。</p>
      <div class="ai-table-wrap">
        <table class="ai-table">
          <thead><tr><th>路径</th><th>含义</th><th>示例</th></tr></thead>
          <tbody>
            <tr><td><code>/</code></td><td>首页与全部零件</td><td><code>/</code></td></tr>
            <tr><td><code>/&lt;分类&gt;/</code></td><td>分类页</td><td><code>/motor/</code></td></tr>
            <tr><td><code>/&lt;分类&gt;/&lt;零件&gt;/</code></td><td>零件详情页（canonical）</td><td><code>/motor/sg90-servo/</code></td></tr>
            <tr><td><code>/ai/</code></td><td>本说明页</td><td><code>/ai/</code></td></tr>
            <tr><td><code>/api/parts/&lt;分类&gt;/&lt;零件&gt;.json</code></td><td>单件完整 JSON</td><td><code>/api/parts/motor/sg90-servo.json</code></td></tr>
            <tr><td><code>/c/…</code>、<code>/p/…</code></td><td>旧版地址，静态跳转与新地址二选一时用新地址</td><td><code>/c/motor/</code> → <code>/motor/</code></td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="ai-section">
      <h2>字段怎么读</h2>
      <div class="ai-table-wrap">
        <table class="ai-table">
          <thead><tr><th>字段</th><th>含义与用法</th><th>常见子字段</th></tr></thead>
          <tbody>
            <tr v-for="f in fields" :key="f[0]">
              <td><code>{{ f[0] }}</code></td>
              <td>{{ f[1] }}</td>
              <td><code>{{ f[2] }}</code></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="ai-notes">
        <p><b>机械精度：</b><code>surveyed</code> 是按机械尺寸图整理的尺寸与孔位；<code>cad</code> 来自厂商 CAD；<code>approximate</code> 是近似外形，不能直接拿去开紧配孔。即使是 surveyed，也请看 <code>mechanical.source.note</code> 里的批次差异提示。</p>
        <p><b>引脚可信度：</b><code>pinmap.verified: false</code> 或引脚 <code>confidence</code> 不是 high 时，回答要提醒用户按实物丝印复核。没有 pinmap 的零件，不代表没有引脚，只表示尚未整理。</p>
        <p><b>电气安全：</b>逻辑电平（<code>logic_voltage</code>）和供电电压（<code>input_voltage</code>）分开看；看到 3.3V 逻辑不等于可以 3.3V 供电，看到 5V 器件要检查 <code>five_v_tolerant</code> 和是否需要电平转换。</p>
      </div>
    </section>

    <section class="ai-section">
      <h2>AI 可以帮用户做什么</h2>
      <div class="ai-grid">
        <article v-for="r in recipes" :key="r[0]" class="ai-card">
          <h3>{{ r[0] }}</h3>
          <p>{{ r[1] }}</p>
        </article>
      </div>
    </section>

    <section class="ai-section">
      <h2>直接复制的提示词</h2>
      <div class="ai-prompt">
        <div class="ai-prompt-head">
          <span>system / 使用约束</span>
          <button class="ai-copy" @click="copyPrompt">{{ copied ? '已复制' : '复制提示词' }}</button>
        </div>
        <pre>{{ promptText }}</pre>
      </div>
    </section>

    <section class="ai-section">
      <h2>一个调用例子</h2>
      <div class="ai-example">
        <p>用户问：“ESP32-C3 SuperMini 怎么接 MPU6050？”</p>
        <ol>
          <li>在 <code>{{ apiIndex }}</code> 里检索 <code>MPU6050</code>，得到路径 <RouterLink to="/sensor/mpu6050/">/sensor/mpu6050/</RouterLink>。</li>
          <li>读取 <code>{{ base }}api/parts/sensor/mpu6050.json</code> 和 <code>{{ base }}api/parts/mcu/esp32-c3-supermini.json</code>。</li>
          <li>核对 MPU6050 的供电与 I2C 引脚、ESP32-C3 SuperMini 的 3.3V 逻辑和可用 GPIO，再给出逐脚接线。</li>
        </ol>
        <p class="ai-sub">先查库、再回答，不凭型号印象补引脚——这才是这个库对 AI 最有用的地方。</p>
      </div>
    </section>

    <section class="ai-section">
      <h2>按分类进入</h2>
      <div class="ai-cats">
        <RouterLink v-for="c in catRows" :key="c.key" :to="`/${c.key}/`" class="ai-cat">
          <b>{{ c.label }}</b><span>{{ c.count }} 件</span><code>/{{ c.key }}/</code>
        </RouterLink>
      </div>
    </section>
  </div>
</template>
