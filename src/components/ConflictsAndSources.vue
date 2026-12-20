<script setup>
import { hostOf } from '../data/labels.js'

defineProps({
  conflicts: { type: Array, default: () => [] },
  resources: { type: Array, default: () => [] },
})
</script>

<template>
  <section v-if="conflicts.length" class="section panel">
    <div class="panel-head">数据冲突<span>不是备注，是待办</span></div>
    <div class="panel-body">
      <div v-for="(c, i) in conflicts" :key="i" class="conflict">
        <div class="c-field">{{ c.field }}</div>
        <div v-for="(v, j) in c.values" :key="j" class="c-item">
          <b>{{ v.source }}</b> → {{ v.value }}
        </div>
        <div class="c-note">{{ c.note }}</div>
        <div v-if="c.resolution" class="c-resolved">已定：{{ c.resolution }}</div>
      </div>
    </div>
  </section>

  <section v-if="resources.length" class="section panel">
    <div class="panel-head">资料来源<span>每条都可点开核对</span></div>
    <div class="panel-body">
      <div class="links">
        <a
          v-for="(r, i) in resources"
          :key="i"
          class="link"
          :href="r.url"
          target="_blank"
          rel="noopener"
        >
          <span class="t">{{ r.type }}</span>
          <span>{{ r.label }}</span>
          <span class="u">{{ hostOf(r.url) }}</span>
        </a>
      </div>
    </div>
  </section>
</template>

<style scoped>
.c-resolved {
  margin-top: 6px;
  color: var(--ok);
  font-size: 12px;
}
</style>
