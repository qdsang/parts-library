<script setup>
import { ref, computed } from 'vue'
import { fnLabel, fnClass, pinHint } from '../data/labels.js'

const props = defineProps({
  pins: { type: Array, default: () => [] },
  activePin: { type: String, default: null },
  extraCount: { type: Number, default: 0 },
})
const emit = defineEmits(['hover'])

const filter = ref('all')

const filters = computed(() => [
  { key: 'all', label: `全部 ${props.pins.length}` },
  { key: 'digital', label: '数字' },
  { key: 'pwm', label: 'PWM' },
  { key: 'analog', label: 'ADC' },
  { key: 'i2c-candidate', label: '可作 I2C' },
  { key: 'power', label: '电源/地' },
])

const shown = computed(() =>
  filter.value === 'all' ? props.pins : props.pins.filter((p) => p.functions?.includes(filter.value))
)

/** 数据自带 note 优先；没有才用系统级提示兜底 */
function noteOf(p) {
  return p.note || pinHint(p)
}
</script>

<template>
  <section class="panel">
    <div class="panel-head">
      引脚表<span>{{ shown.length }} / {{ pins.length }} 个可接线焊盘<template v-if="extraCount"> · 另有 {{ extraCount }} 个内列焊盘见引脚示意图</template></span>
    </div>

    <div class="filters">
      <button
        v-for="f in filters"
        :key="f.key"
        :class="{ on: filter === f.key }"
        @click="filter = f.key"
      >
        {{ f.label }}
      </button>
    </div>

    <div style="overflow-x: auto">
      <table class="pins">
        <thead>
          <tr>
            <th style="width: 66px">丝印</th>
            <th style="width: 232px">能力</th>
            <th style="width: 62px">置信度</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="p in shown"
            :key="p.id"
            :class="{ active: activePin === p.id }"
            @mouseenter="emit('hover', p.id)"
            @mouseleave="emit('hover', null)"
          >
            <td><span class="silk-name">{{ p.silkscreen ?? p.id }}</span></td>
            <td>
              <span v-for="f in p.functions" :key="f" class="fn" :class="fnClass(f)">
                {{ fnLabel(f) }}
              </span>
            </td>
            <td><span class="conf" :class="'conf-' + p.confidence">{{ p.confidence }}</span></td>
            <td class="note">{{ noteOf(p) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
