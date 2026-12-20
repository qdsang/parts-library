<script setup>
import { computed } from 'vue'

/**
 * 机械真值面板。
 *
 * 这一块回答的是一个很具体的问题：「这个 3D 能不能拿去开工装」。
 * 所以它不描绘外观，只摆数字：板框、安装孔、排针孔、孔径、孔位，
 * 每个数字后面跟着它从哪来。图纸上没标的就明说没标 —— 猜出来的孔位
 * 比没有孔位更坏，工装照着做出来会报废。
 */
const props = defineProps({
  part: { type: Object, required: true },
})

const mech = computed(() => props.part?.mechanical ?? null)
const outline = computed(() => mech.value?.outline ?? null)
const holes = computed(() => mech.value?.mount_holes ?? [])
const headers = computed(() => mech.value?.headers ?? null)
const pinHoleCount = computed(() => {
  const h = headers.value
  return h ? (h.rows ?? 2) * (h.count ?? 0) : 0
})
const totalHoles = computed(() => holes.value.length + pinHoleCount.value)

const surveyed = computed(() => mech.value?.grade === 'surveyed')
const isCad = computed(() => mech.value?.grade === 'cad')
/** 安装孔是不是逐孔都标了「图纸直标」——只要有一个是折算的，就不算 */
const holesFromDrawing = computed(
  () =>
    holes.value.length > 0 &&
    holes.value.every((h) => (h.pos_source ?? mech.value?.mount_holes_source) === 'drawing')
)
const headersFromDrawing = computed(() => headers.value?.source === 'drawing')

/** 一句话结论：按来源分级说，别把"卖家标注的外形"说成"尺寸图" */
const verdict = computed(() => {
  if (surveyed.value) return { ok: true, b: '孔位来自机械尺寸图，可开工装' }
  if (isCad.value)
    return totalHoles.value > 0
      ? { ok: true, b: '外形与开孔来自厂商 3D，可开工装' }
      : { ok: false, b: '外形按厂商 3D，孔位未采集' }
  if (holesFromDrawing.value && headersFromDrawing.value)
    return { ok: true, b: '板框、安装孔、排针孔都来自图纸' }
  if (holesFromDrawing.value) return { ok: false, b: '板框与安装孔来自图纸，排针孔按标准间距' }
  if (headersFromDrawing.value && !holes.value.length)
    return { ok: true, b: '板框与排针孔来自图纸，这块板没有安装孔' }
  if (!holes.value.length && mech.value?.mount_holes_source === 'confirmed_none')
    return { ok: false, b: '这块板没有独立安装孔，靠排针固定' }
  if (mech.value?.mount_holes_source === 'unmeasured' && headers.value)
    return { ok: false, b: '排针孔是折算的，安装孔坐标还没采' }
  if (totalHoles.value > 0) return { ok: false, b: '外形有出处，孔位是折算的，装前量一遍' }
  return { ok: false, b: '外形有出处，孔位未采集' }
})

const gradeText = computed(() => {
  if (!mech.value) return '未采集'
  if (surveyed.value) return '尺寸图录入'
  if (isCad.value) return '厂商 3D'
  return '资料标注'
})

/** 一行里混着 measured / derived / assumed，用短语而不是图标讲清楚 */
const SRC_TEXT = {
  drawing: '图纸直标',
  derived: '按孔距折算',
  assumed: '未标·推定',
  measured: '实测',
  estimated: '估',
  unmeasured: '图纸有孔·坐标未采',
}
const srcLabel = (s) => SRC_TEXT[s] ?? '未注明'

const missing = computed(() => {
  const out = []
  if (!outline.value) out.push('板框轮廓')
  if (!holes.value.length) out.push('安装孔位')
  if (!headers.value) out.push('排针网格')
  return out
})
</script>

<template>
  <section class="section panel mech">
    <div class="panel-head">
      机械真值<span>{{ gradeText }}</span>
    </div>

    <div class="panel-body">
      <template v-if="mech">
        <div class="mech-verdict" :class="verdict.ok ? 'ok' : 'warn'">
          <b>{{ verdict.b }}</b>
          <p v-if="verdict.ok">
            下面的坐标原点在板子左下角、Y 朝上，单位 mm，和图纸同向。3D 里的通孔与这份
            DXF 用的是同一组数字，不是各画各的。
          </p>
        </div>

        <table class="specs mech-table">
          <tbody>
          <tr v-if="outline">
            <td class="k">板框</td>
            <td class="v">
              {{ outline.length_mm }} × {{ outline.width_mm }} × {{ mech.thickness_mm }} mm
            </td>
          </tr>
          <tr v-else>
            <td class="k">板框</td>
            <td class="v">
              只录了外形尺寸 {{ part.dimensions?.length }} × {{ part.dimensions?.width }} mm
              <em class="mech-src">{{ part.dimensions?.length ? '取资料值' : '未采集' }}</em>
            </td>
          </tr>
          <tr v-if="outline && outline.corner_r_mm != null">
            <td class="k">圆角</td>
            <td class="v">
              R{{ outline.corner_r_mm }}<em class="mech-src">{{ srcLabel(outline.corner_r_source) }}</em>
            </td>
          </tr>
          <tr v-if="outline && outline.shape === 'polygon'">
            <td class="k">外形</td>
            <td class="v">
              多边形 {{ outline.points?.length ?? 0 }} 顶点
              <em class="mech-src">缺角按图纸走，不是圆角矩形</em>
            </td>
          </tr>
          <tr>
            <td class="k">通孔合计</td>
            <td class="v">{{ totalHoles }} 个</td>
          </tr>
          <tr v-if="headers">
            <td class="k">排针网格</td>
            <td class="v">
              {{ headers.rows > 1 ? `${headers.rows} × ${headers.count}` : `${headers.count} 针` }} @ {{ headers.pitch_mm }}mm · 钻孔 ø{{ headers.drill_d_mm }}
              <em class="mech-src">
                {{ headers.along === 'z'
                  ? `该排距左沿 ${headers.first_x_mm}mm，首针距下沿 ${headers.first_z_mm}mm`
                  : `首针距左沿 ${headers.first_x_mm}mm` }}
                · {{ headers.rows > 1 ? `排距 ${headers.row_gap_mm}mm` : '单排' }}
              </em>
            </td>
          </tr>
          </tbody>
        </table>

        <div v-if="holes.length" class="mech-sub">安装孔 · {{ holes.length }} 个</div>
        <table v-if="holes.length" class="pins mech-holes">
          <thead>
            <tr>
              <th>位置</th>
              <th>X</th>
              <th>Y</th>
              <th>孔径</th>
              <th>来源</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(h, i) in holes" :key="i">
              <td>{{ h.label }}</td>
              <td>{{ h.x.toFixed(2) }}</td>
              <td>{{ h.y.toFixed(2) }}</td>
              <td>ø{{ h.d }}</td>
              <td class="mech-src-cell">{{ srcLabel(h.pos_source) }}</td>
            </tr>
          </tbody>
        </table>

        <p v-if="headers?.note" class="mech-note">{{ headers.note }}</p>
        <p v-if="headers?.pin_order" class="mech-note">
          孔 ↔ 引脚：按图纸丝印对齐 {{ headers.pin_order.matched }}，
          side a 在{{ headers.pin_order.side_a_row === 'low' ? '低侧' : '高侧' }}一排{{ headers.pin_order.side_a_reversed ? '、顺序相反' : '' }}
        </p>
        <p v-if="mech.caveat" class="mech-caveat">{{ mech.caveat }}</p>
        <p v-if="mech.source" class="mech-note">
          来源：<a :href="mech.source.url" target="_blank" rel="noopener">{{ mech.source.name }}</a>
          <template v-if="mech.cross_check">
            · 交叉核对 <a :href="mech.cross_check.url" target="_blank" rel="noopener">{{
              mech.cross_check.name
            }}</a>
            标 {{ mech.cross_check.value }}
          </template>
        </p>

        <div class="mech-actions">
          <a v-if="part.dxfUrl" class="mech-btn" :href="part.dxfUrl" download>
            下载 DXF · 板框 + {{ totalHoles }} 孔
          </a>
          <span class="mech-hint">Fusion / AutoCAD / 激光切割 直接打开</span>
        </div>
      </template>

      <template v-else>
        <div class="mech-verdict warn">
          <b>这件还没有机械数据</b>
          <p>
            3D 是按外形近似拼的示意体，没有采集{{ missing.join('、') }}，不能拿去开工装：
            孔位差一点，做出来的夹具就装不进去。
          </p>
        </div>
        <p class="mech-note">
          要补齐，需要有出处的机械尺寸图（厂商 DXF / 图样，或卡尺实测）。有图的话这一块会被填满，
          3D 会自动开真通孔并给出 DXF。
        </p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.mech-verdict {
  padding: 12px 14px;
  border-radius: 7px;
  border: 1px solid var(--line);
  background: var(--panel2);
  margin-bottom: 14px;
}
.mech-verdict b {
  font-size: 13.5px;
}
.mech-verdict p {
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--muted);
}
.mech-verdict.ok {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
}
.mech-verdict.ok b {
  color: var(--accent);
}
.mech-table td {
  font-size: 13px;
}
.mech-src {
  font-style: normal;
  margin-left: 8px;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--dim);
}
.mech-sub {
  margin: 16px 0 6px;
  font: 11px/1 var(--mono);
  letter-spacing: 0.16em;
  color: var(--dim);
}
.mech-holes td {
  font-family: var(--mono);
  font-size: 12.5px;
}
.mech-src-cell {
  color: var(--dim);
}
.mech-note {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--muted);
}
/* 边界说明要显眼一点：它不是免责话术，是"哪部分别信"的具体清单 */
.mech-caveat {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-left: 2px solid var(--tint-warn-line);
  background: var(--tint-warn);
  border-radius: 0 6px 6px 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--warn);
}
.mech-note a {
  color: var(--info);
  text-decoration: none;
}
.mech-note a:hover {
  text-decoration: underline;
}
.mech-actions {
  margin-top: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.mech-btn {
  font: 12px var(--mono);
  padding: 7px 12px;
  border-radius: 6px;
  border: 1px solid var(--line-strong);
  background: var(--panel2);
  color: var(--fg);
  text-decoration: none;
}
.mech-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.mech-hint {
  font-size: 11.5px;
  color: var(--dim);
}
</style>
