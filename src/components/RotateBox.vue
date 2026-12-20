<template>
  <div ref="wrap" class="rot-box">
    <div class="rot-inner" :style="innerStyle"><slot /></div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'

const props = defineProps({
  rot: { type: Number, default: 0 },
})

const wrap = ref(null)
const w = ref(0)
const h = ref(0)
let ro = null

function measure() {
  if (!wrap.value) return
  w.value = wrap.value.clientWidth
  h.value = wrap.value.clientHeight
}

onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && wrap.value) {
    ro = new ResizeObserver(measure)
    ro.observe(wrap.value)
  }
})

onBeforeUnmount(() => {
  ro?.disconnect()
  ro = null
})

const innerStyle = computed(() => {
  const deg = ((props.rot % 360) + 360) % 360
  const odd = deg === 90 || deg === 270
  const W = w.value
  const H = h.value
  if (!W || !H) {
    return {
      width: '100%',
      height: '100%',
      transform: `translate(-50%, -50%) rotate(${deg}deg)`,
    }
  }
  // 旋转 90° / 270° 时把内容盒子的宽高对调，保证旋转后仍完整落在容器里、尽量占满
  return {
    width: (odd ? H : W) + 'px',
    height: (odd ? W : H) + 'px',
    transform: `translate(-50%, -50%) rotate(${deg}deg)`,
  }
})
</script>

<style scoped>
.rot-box {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.rot-inner {
  position: absolute;
  left: 50%;
  top: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.rot-inner > :deep(img) {
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  display: block;
}
.rot-inner > :deep(svg) {
  width: 100%;
  height: 100%;
}
</style>