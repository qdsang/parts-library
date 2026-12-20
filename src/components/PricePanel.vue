<script setup>
import { computed } from 'vue'
import { fmtDate } from '../data/labels.js'

const props = defineProps({
  price: { type: Object, default: () => ({}) },
  offers: { type: Array, default: () => [] },
})

// 按价格排序：区间条上的点要从左到右，否则看起来是乱的
const sorted = computed(() => [...props.offers].sort((a, b) => a.price - b.price))
const subline = computed(() => {
  const n = props.offers.length
  if (!n) return '未逐店采样 · 以下为经验区间'
  if (!props.price?.checked_at) return `采样 ${n} 家 · 未标注日期`
  return `采样 ${n} 家 · ${fmtDate(props.price.checked_at)}`
})

const range = computed(() => props.price.range ?? [0, 0])
const lo = computed(() => range.value[0])
const hi = computed(() => range.value[1])
const span = computed(() => Math.max(hi.value - lo.value, 0.01))

/** 报价点落在区间条上的位置（百分比） */
const dotStyle = (o) => ({
  left: `${Math.min(100, Math.max(0, ((o.price - lo.value) / span.value) * 100))}%`,
})

/** 价格数据有时效性，超过 90 天提示需要重新核对 */
const staleDays = computed(() => {
  if (!props.price.checked_at) return null
  const then = new Date(props.price.checked_at)
  if (Number.isNaN(then.getTime())) return null
  return Math.floor((Date.now() - then.getTime()) / 86400000)
})
</script>

<template>
  <section class="section panel">
    <div class="panel-head">
      参考价格<span>{{ subline }}</span>
    </div>

    <div class="panel-body">
      <div class="price-head">
        <div class="price-big">¥{{ lo }}–{{ hi }}<small>{{ price.currency }}</small></div>
        <div class="price-typical">主流成交 ¥{{ price.typical }}</div>
      </div>

      <div class="range-box">
        <div class="range-track">
          <div class="range-line"></div>
          <div class="range-fill" style="left: 0; width: 100%"></div>
          <div v-for="(o, i) in sorted" :key="i" class="range-dot" :style="dotStyle(o)">
            <span class="range-tip">¥{{ o.price }} · {{ o.seller }}</span>
          </div>
        </div>
        <div class="range-ends"><span>¥{{ lo }}</span><span>¥{{ hi }}</span></div>
      </div>

      <table v-if="sorted.length" class="offers">
        <thead>
          <tr>
            <th style="width: 70px">平台</th>
            <th style="width: 130px">卖家</th>
            <th style="width: 90px">价格</th>
            <th>备注</th>
            <th style="width: 70px">链接</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(o, i) in sorted" :key="i">
            <td style="color: var(--muted)">{{ o.platform }}</td>
            <td>{{ o.seller }}</td>
            <td class="p">¥{{ o.price }}</td>
            <td class="note">{{ o.note }}</td>
            <td>
              <a :href="o.url" target="_blank" rel="noopener">打开 ↗</a>
            </td>
          </tr>
        </tbody>
      </table>

      <p v-if="!sorted.length" class="no-offer">
        这个零件还没有逐店采样的报价，上面的区间是按常见电商散买价估的经验值。
        有实测价就在下面的「反馈问题」里贴一条，攒够了再更新这里。
      </p>

      <div class="buy-note">
        <b>价格是区间不是数字。</b>同款价差能到 4 倍：低价的多为无排针裸板或需凑单，
        高价通常捆绑扩展底板、外壳或线材。<template v-if="price.checked_at">价格和链接都是 {{ fmtDate(price.checked_at) }} 的快照，
        下单前自己再核对一次。</template><template v-else>这一条还没标注采样日期，别当现价用。</template>
        <span v-if="staleDays !== null && staleDays > 90" class="stale">
          这条价格已经 {{ staleDays }} 天没更新，可能已失效。
        </span>
        <br />
        <b>购物怎么接：</b>静态站没有后端，不做下单。做三件更实际的事 ——
        ① 每个零件挂「报价点」而不是「一个价格」；② 项目 BOM 视图一键导出多件清单，每行带深链；
        ③ 缺件时用「型号 + 封装 + 数量」生成搜索词直接跳转。
      </div>
    </div>
  </section>
</template>

<style scoped>
.no-offer {
  margin: 14px 0 0;
  padding: 10px 12px;
  border-left: 2px solid var(--line);
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.7;
}
.stale {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 3px;
  background: #2a1414;
  color: #e08a8a;
  font-size: 11px;
}
</style>
