<script setup>
import { computed } from 'vue'
import { connectorLabel, currentLabel } from '../data/labels.js'

/**
 * 接口面板：把一个零件"怎么连、怎么装"讲清楚。
 * 引脚表回答"哪个脚是什么"，这里回答"用什么线、几伏、怎么固定"。
 * 两者互补，不能合并——很多件（电机、灯、线材）根本没有 GPIO 概念。
 */
const props = defineProps({
  part: { type: Object, required: true },
})

const el = computed(() => props.part.interfaces?.electrical ?? {})
const me = computed(() => props.part.interfaces?.mechanical ?? {})

const voltRange = computed(() => {
  const v = el.value.input_voltage
  if (!Array.isArray(v) || v.length !== 2) return null
  return v[0] === v[1] ? `${v[0]} V` : `${v[0]}–${v[1]} V`
})

const mountLabel = {
  header: '排针插接',
  screw: '螺丝固定',
  adhesive: '双面胶/胶水',
  shaft: '轴连接',
  none: '无固定位',
}

const rows = computed(() => {
  const out = []
  const e = el.value
  const m = me.value
  if (e.connector) out.push(['接口/端子', connectorLabel(e.connector)])
  if (e.logic_voltage != null) out.push(['信号电平', `${e.logic_voltage} V`])
  if (voltRange.value) out.push(['供电范围', voltRange.value])
  if (e.five_v_tolerant === true) out.push(['5V 耐受', '可以，信号脚可直接接 5V'])
  else if (e.five_v_tolerant === false) out.push(['5V 耐受', '不可以，接 5V 需电平转换或分压'])
  if (e.supply_current_ma && typeof e.supply_current_ma === 'object') {
    const parts = Object.entries(e.supply_current_ma)
      .filter(([k]) => k !== 'note')
      .map(([k, v]) => `${currentLabel(k)} ${v}mA`)
    if (parts.length) out.push(['电流', parts.join(' / ')])
  }
  if (m.mount) out.push(['安装方式', mountLabel[m.mount] ?? m.mount])
  if (m.header_pitch) out.push(['排针间距', `${m.header_pitch} mm`])
  if (m.pin_count) out.push(['引脚数', `${m.pin_count}`])
  if (m.shaft_dia) out.push(['轴径', `${m.shaft_dia} mm${m.shaft_flat ? '（D 型）' : '（圆轴）'}`])
  if (m.mount_hole_dia) out.push(['安装孔', `Φ${m.mount_hole_dia} mm`])
  if (m.hole_pitch) out.push(['孔距', `${m.hole_pitch} mm`])
  if (m.connector) out.push(['机械接口', m.connector])
  return out
})

const builtin = computed(() => props.part.builtin ?? [])
</script>

<template>
  <section class="panel">
    <div class="panel-head">接口<span>电气与机械</span></div>
    <div class="panel-body" style="padding: 6px 16px 12px">
      <table class="specs">
        <tbody>
        <tr v-for="[k, v] in rows" :key="k">
          <td class="k">{{ k }}</td>
          <td class="v">{{ v }}</td>
        </tr>
        <tr v-if="!rows.length">
          <td class="k">—</td>
          <td class="v">这个零件还没录入接口信息</td>
        </tr>
        </tbody>
      </table>

      <p v-if="el.note" class="iface-note">{{ el.note }}</p>

      <div v-if="builtin.length" class="builtin">
        <div class="builtin-head">板载器件</div>
        <div v-for="b in builtin" :key="b.type + (b.pin ?? '')" class="builtin-row">
          <span class="builtin-type">{{ b.type }}</span>
          <span class="builtin-pin">{{ b.pin ?? '不受控' }}</span>
          <span class="builtin-note">{{ b.note }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.iface-note {
  margin: 10px 0 0;
  padding: 9px 11px;
  background: var(--panel2);
  border-left: 2px solid var(--line-strong);
  border-radius: 0 4px 4px 0;
  font-size: 11.5px;
  line-height: 1.75;
  color: var(--muted);
}
.builtin {
  margin-top: 12px;
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.builtin-head {
  font: 10px/1 var(--mono);
  letter-spacing: 1px;
  color: var(--muted);
  margin-bottom: 6px;
}
.builtin-row {
  display: grid;
  grid-template-columns: 96px 92px 1fr;
  gap: 8px;
  padding: 3px 0;
  font-size: 11.5px;
  align-items: baseline;
}
.builtin-type {
  color: var(--text);
}
.builtin-pin {
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--accent);
}
.builtin-note {
  color: var(--muted);
  line-height: 1.6;
}
</style>
