<script setup>
import { ref, watch, nextTick, onMounted } from 'vue'

const props = defineProps({
  svg: { type: String, default: '' },
  warn: { type: String, default: '' },
  activePin: { type: String, default: null },
})
const emit = defineEmits(['hover'])

const box = ref(null)

/**
 * SVG 是 v-html 注入的，Vue 不接管它内部的节点，
 * 所以用事件委托读取 data-pin，高亮则直接改 class。
 * 不走 props 驱动重渲染，避免每次悬停重建整张 SVG。
 */
function onOver(e) {
  const el = e.target?.closest?.('.pin')
  if (el?.dataset?.pin) emit('hover', el.dataset.pin)
}
function onLeave() {
  emit('hover', null)
}

watch(
  () => props.activePin,
  async (id) => {
    await nextTick()
    const root = box.value
    if (!root) return
    root.querySelectorAll('.pin').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.pin === id)
    })
  }
)

onMounted(() => {
  const root = box.value
  if (!root) return
  root.querySelectorAll('.pin').forEach((el) => {
    el.classList.toggle('is-active', el.dataset.pin === props.activePin)
  })
})
</script>

<template>
  <section class="panel pin-figure">
    <div class="panel-head">引脚位置<span>悬停高亮，与表格联动</span></div>
    <div v-if="warn" class="warn-bar">⚠ {{ warn }}</div>
    <div ref="box" class="svg-holder" v-html="svg" @mouseover="onOver" @mouseleave="onLeave"></div>
  </section>
</template>
