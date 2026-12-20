<script setup>
import { computed } from 'vue'

const props = defineProps({
  dimensions: { type: Object, required: true },
  stock: { type: Object, default: () => ({}) },
  model: { type: Object, default: () => ({}) },
  mount: { type: String, default: '' },
})

const size = computed(
  () => `${props.dimensions.length} × ${props.dimensions.width} × ${props.dimensions.height} mm`
)

/** 模型来源说人话：这里不是给建模的人看的，是给"要不要动手"的人看的 */
const MODEL_TEXT = {
  vendor: '厂商三维图纸直读',
  draft: '按外形粗建，孔位待核',
  none: '没有模型',
}
const modelText = computed(() => MODEL_TEXT[props.model.status] ?? props.model.status ?? '—')
</script>

<template>
  <section class="panel">
    <div class="panel-head">物理与库存<span>dimensions / stock</span></div>
    <div class="panel-body">
      <dl class="kv">
        <dt>外形</dt>
        <dd>{{ size }}</dd>
        <dt>重量</dt>
        <dd>{{ dimensions.weight }} g</dd>
        <dt>安装</dt>
        <dd>{{ mount || '—' }}</dd>
        <dt>模型</dt>
        <dd>{{ modelText }}</dd>
        <dt>库存</dt>
        <dd>{{ stock.qty }} 件 · {{ stock.location }}</dd>
      </dl>
    </div>
  </section>
</template>
