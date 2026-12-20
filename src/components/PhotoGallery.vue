<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { viewLabel } from '../data/labels.js'
import RotateBox from './RotateBox.vue'

const props = defineProps({
  // 不叫 part：HTML 有同名全局属性，容易和 prop 透传打架
  item: { type: Object, required: true },
})

const photos = computed(() => props.item.photos ?? [])
const idx = ref(0)
const cur = computed(() => photos.value[idx.value] ?? {})

const licenseText = (lic) => (lic === 'unknown' ? '未确认，仅本地参考' : lic)

/* ---------------- 缩放 / 旋转 / 拖动 ---------------- */
const rot = ref(0)
const zoom = ref(1)
const panX = ref(0)
const panY = ref(0)
const lightbox = ref(false)

const MIN_INLINE = 1
const MAX_ZOOM = 6

function clampZoom(z) {
  return Math.min(MAX_ZOOM, Math.max(lightbox.value ? 0.5 : MIN_INLINE, z))
}
function resetView() {
  rot.value = 0
  zoom.value = 1
  panX.value = 0
  panY.value = 0
}
function zoomBy(d) {
  zoom.value = clampZoom(Math.round((zoom.value + d) * 100) / 100)
  if (zoom.value <= 1) {
    panX.value = 0
    panY.value = 0
  }
}
function rotateBy(d) {
  rot.value = (rot.value + d + 360) % 360
  panX.value = 0
  panY.value = 0
}
function openLightbox() {
  lightbox.value = true
}
function closeLightbox() {
  lightbox.value = false
  zoom.value = 1
  panX.value = 0
  panY.value = 0
}
function pick(i) {
  idx.value = (i + photos.value.length) % photos.value.length
  resetView()
}
function next() {
  if (photos.value.length > 1) pick(idx.value + 1)
}
function prev() {
  if (photos.value.length > 1) pick(idx.value - 1)
}

const imgStyle = computed(() => ({
  transform: `translate(${panX.value}px, ${panY.value}px) scale(${zoom.value})`,
}))

/* 拖动平移（放大后）；同时区分"拖动"和"点击" */
let drag = null
let suppressClick = false
function startDrag(e) {
  if (e.button != null && e.button !== 0) return
  drag = { sx: e.clientX, sy: e.clientY, px: panX.value, py: panY.value, moved: false }
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function moveDrag(e) {
  if (!drag) return
  const dx = e.clientX - drag.sx
  const dy = e.clientY - drag.sy
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true
  if (drag.moved && zoom.value > 1) {
    panX.value = drag.px + dx
    panY.value = drag.py + dy
  }
}
function endDrag(e) {
  if (!drag) return
  if (drag.moved) suppressClick = true
  drag = null
  e.currentTarget.releasePointerCapture?.(e.pointerId)
}
function onInlineClick() {
  if (suppressClick) {
    suppressClick = false
    return
  }
  openLightbox()
}
function onWheel(e) {
  if (!lightbox.value) return
  e.preventDefault()
  zoomBy(e.deltaY < 0 ? 0.25 : -0.25)
}

function onKey(e) {
  if (!lightbox.value) return
  if (e.key === 'Escape') closeLightbox()
  else if (e.key === '+' || e.key === '=') zoomBy(0.25)
  else if (e.key === '-') zoomBy(-0.25)
  else if (e.key === '0') resetView()
  else if (e.key === 'r' || e.key === 'R') rotateBy(90)
  else if (e.key === 'ArrowLeft') prev()
  else if (e.key === 'ArrowRight') next()
}

watch(lightbox, (open) => {
  if (typeof document === 'undefined') return
  document.body.style.overflow = open ? 'hidden' : ''
})
onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  if (typeof document !== 'undefined') document.body.style.overflow = ''
})
</script>

<template>
  <section class="panel">
    <div class="panel-head">实物照片</div>

    <div v-if="!photos.length" style="padding: 24px 16px; color: var(--muted)">
      这个零件还没录入照片
    </div>

    <!-- 大图 + 底部缩略图条；和 3D 并排时横向铺开比竖排省高度 -->
    <template v-else>
      <div class="photo-main">
        <span class="photo-tag">{{ viewLabel(cur.view) }}</span>
        <div
          class="photo-view"
          :class="{ zoomed: zoom > 1 }"
          @click="onInlineClick"
          @pointerdown="startDrag"
          @pointermove="moveDrag"
          @pointerup="endDrag"
          @pointercancel="endDrag"
        >
          <RotateBox :rot="rot">
            <img :src="cur.url" :alt="`${item.name} ${cur.view}`" :style="imgStyle" draggable="false" />
          </RotateBox>
        </div>
        <div class="photo-tools" @click.stop>
          <button type="button" title="缩小" aria-label="缩小" :disabled="zoom <= 1" @click="zoomBy(-0.5)">−</button>
          <button type="button" title="放大" aria-label="放大" @click="zoomBy(0.5)">＋</button>
          <button type="button" title="向左旋转 90°" aria-label="向左旋转" @click="rotateBy(-90)">↺</button>
          <button type="button" title="向右旋转 90°" aria-label="向右旋转" @click="rotateBy(90)">↻</button>
          <button type="button" title="复位（1:1）" aria-label="复位" @click="resetView">复位</button>
          <button type="button" class="enlarge" title="放大查看" aria-label="放大查看" @click="openLightbox">⤢ 放大</button>
        </div>
      </div>

      <div class="photo-foot">
        <div class="photo-thumbs">
          <button
            v-for="(ph, i) in photos"
            :key="i"
            :class="{ on: i === idx }"
            :title="viewLabel(ph.view)"
            @click="pick(i)"
          >
            <img :src="ph.url" :alt="ph.view" />
          </button>
        </div>
        <div class="photo-meta">
          来源：{{ cur.source }}　版权：<b>{{ licenseText(cur.license) }}</b><br />
          {{ cur.note }}
        </div>
      </div>
    </template>

    <!-- 放大查看弹层 -->
    <div v-if="lightbox" class="photo-lb" role="dialog" aria-modal="true" @click.self="closeLightbox">
      <div class="lb-bar">
        <div class="lb-title">
          <b>{{ item.name }}</b>
          <span>{{ viewLabel(cur.view) }} · {{ idx + 1 }} / {{ photos.length }}</span>
        </div>
        <div class="lb-tools">
          <button type="button" title="缩小" :disabled="zoom <= 0.5" @click="zoomBy(-0.5)">−</button>
          <span class="lb-zoom">{{ Math.round(zoom * 100) }}%</span>
          <button type="button" title="放大" :disabled="zoom >= MAX_ZOOM" @click="zoomBy(0.5)">＋</button>
          <button type="button" title="向左旋转 90°" @click="rotateBy(-90)">↺</button>
          <button type="button" title="向右旋转 90°" @click="rotateBy(90)">↻</button>
          <button type="button" title="复位" @click="resetView">复位</button>
          <button type="button" class="lb-close" title="关闭 (Esc)" @click="closeLightbox">✕ 关闭</button>
        </div>
      </div>
      <button v-if="photos.length > 1" type="button" class="lb-nav prev" title="上一张" @click="prev">‹</button>
      <div
        class="lb-stage"
        :class="{ zoomed: zoom > 1 }"
        @click.self="closeLightbox"
        @wheel="onWheel"
        @pointerdown="startDrag"
        @pointermove="moveDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
      >
        <RotateBox :rot="rot">
          <img :src="cur.url" :alt="`${item.name} ${cur.view}`" :style="imgStyle" draggable="false" />
        </RotateBox>
      </div>
      <button v-if="photos.length > 1" type="button" class="lb-nav next" title="下一张" @click="next">›</button>
      <div class="lb-hint">滚轮缩放 · 放大后拖动平移 · R 旋转 · ← → 切图 · Esc 关闭</div>
    </div>
  </section>
</template>

<style scoped>
.photo-view {
  position: absolute;
  inset: 0;
  cursor: zoom-in;
  touch-action: none;
}
.photo-view.zoomed {
  cursor: grab;
}
.photo-view.zoomed:active {
  cursor: grabbing;
}
.photo-tools {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  display: flex;
  gap: 4px;
}
.photo-tools button {
  height: 27px;
  min-width: 27px;
  padding: 0 7px;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: color-mix(in srgb, var(--panel) 88%, transparent);
  color: var(--muted);
  font: 11px/1 var(--mono);
  cursor: pointer;
  transition: 0.14s;
  backdrop-filter: blur(4px);
}
.photo-tools button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--text);
}
.photo-tools button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.photo-tools .enlarge {
  padding: 0 9px;
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
}

/* 放大查看弹层 */
.photo-lb {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(5, 8, 10, 0.93);
  display: flex;
  flex-direction: column;
  padding: 14px 18px 34px;
  color: #eef3ef;
}
.lb-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  flex: none;
  padding-bottom: 10px;
}
.lb-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}
.lb-title b {
  color: #eef3ef;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lb-title span {
  font: 11px/1 var(--mono);
  color: #9fb0a5;
  white-space: nowrap;
}
.lb-tools {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 5px;
}
.lb-tools button {
  height: 30px;
  min-width: 30px;
  padding: 0 9px;
  border: 1px solid var(--line-strong);
  border-radius: 5px;
  background: var(--btn-bg);
  color: var(--muted);
  font: 12px/1 var(--mono);
  cursor: pointer;
  transition: 0.14s;
}
.lb-tools button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--text);
}
.lb-tools button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.lb-zoom {
  min-width: 46px;
  text-align: center;
  font: 11px/1 var(--mono);
  color: var(--dim);
}
.lb-tools .lb-close {
  margin-left: 6px;
  color: var(--text);
  border-color: var(--line-strong);
}
.lb-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  touch-action: none;
}
.lb-stage.zoomed {
  cursor: grab;
}
.lb-stage.zoomed:active {
  cursor: grabbing;
}
.lb-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 2;
  width: 42px;
  height: 64px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--panel) 70%, transparent);
  color: var(--text);
  font: 30px/1 var(--mono);
  cursor: pointer;
  transition: 0.14s;
}
.lb-nav:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.lb-nav.prev {
  left: 8px;
}
.lb-nav.next {
  right: 8px;
}
.lb-hint {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 10px;
  text-align: center;
  font: 10.5px/1.4 var(--mono);
  color: #8c9a91;
  pointer-events: none;
}
@media (max-width: 640px) {
  .photo-tools .enlarge {
    padding: 0 6px;
    font-size: 10px;
  }
  .photo-tools button {
    padding: 0 5px;
  }
  .photo-lb {
    padding: 10px 8px 30px;
  }
  .lb-nav {
    width: 34px;
    height: 52px;
  }
  .lb-hint {
    display: none;
  }
}
</style>
