<script setup>
import { srcLabel, fmtSpec } from '../data/labels.js'

defineProps({
  specs: { type: Array, default: () => [] },
})
</script>

<template>
  <section class="panel">
    <div class="panel-head">规格参数<span>每个值带来源</span></div>
    <div class="panel-body" style="padding: 6px 16px 10px">
      <table class="specs">
        <tbody>
        <tr v-for="s in specs" :key="s.key">
          <td class="k">{{ s.label }}</td>
          <td class="v">
            {{ fmtSpec(s) }}
            <span class="src" :class="'src-' + s.source">{{ srcLabel(s.source) }}</span>
            <span v-if="s.note" class="spec-note">{{ s.note }}</span>
          </td>
        </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
