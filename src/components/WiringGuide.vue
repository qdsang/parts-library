<script setup>
import { ref } from 'vue'
import { wiringModules } from '../data/wiring.js'

const cur = ref(wiringModules[0])
const ICON = { ok: '✓', warn: '!', bad: '×' }
</script>

<template>
  <section class="section panel">
    <div class="panel-head">接线检查器<span>选模块看能不能直连</span></div>
    <div class="panel-body">
      <div class="chips">
        <button
          v-for="m in wiringModules"
          :key="m.n"
          class="chip"
          :class="{ on: cur === m }"
          @click="cur = m"
        >
          {{ m.n }}
        </button>
      </div>

      <div v-if="cur" class="verdict" :class="'v-' + cur.v">
        <div class="v-head">
          <div class="v-ic">{{ ICON[cur.v] }}</div>
          <div class="v-title">{{ cur.t }}</div>
        </div>
        <div class="v-body">{{ cur.b }}</div>
        <div class="v-wire">{{ cur.w }}</div>
      </div>
    </div>
  </section>
</template>
