#!/usr/bin/env node
/**
 * 生成零件资产（npm run assets）。对 parts/ 下每个零件：
 *   1. board.svg   —— 有 pinmap 就出引脚图
 *   2. model/*.glb —— 有 model.geometry 就按声明式几何拼装
 *
 * 两套渲染器，靠数据自己分流：
 *   · 精确渲染：pinmap 带 canvas 绝对坐标（样板件 esp32-s3，位置手调过）
 *   · 通用渲染：pinmap 只给 layout + pins，坐标由本脚本算出来
 *
 * 几何同理：model.geometry 是声明式（盒体/圆柱），没有就回落到内置的
 * boardModel()。这样加新零件不用改这个脚本，只往 YAML 里加几何描述。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import earcut from 'earcut'
import { buildGlb } from './lib/glb.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PARTS = path.join(ROOT, 'parts')

// 引脚分组兼容两种写法：a/b（通用格式）与 left/right（精确画布格式）
const isSideA = (p) => p?.side == null || p.side === 'a' || p.side === 'left'
const isSideB = (p) => p?.side === 'b' || p?.side === 'right'

/* ---------------------------------------------------------------- *
 * 引脚图 · 精确渲染（带 canvas 绝对坐标的老格式）
 * ---------------------------------------------------------------- */
function svgPrecise(part, pinmap) {
  const c = pinmap.canvas
  const OX = c.offset_x
  const OY = c.offset_y
  const PW = c.width_px
  const PH = c.height_px
  const AW = c.view_box.w
  const AH = c.view_box.h
  const L = OX
  const R = OX + PW
  const T = OY
  const B = OY + PH

  const lm = {}
  for (const item of pinmap.landmarks) if (!lm[item.type]) lm[item.type] = item

  const X = (v) => OX + v
  const Y = (v) => OY + v

  let antPath = ''
  if (lm.antenna) {
    const a = lm.antenna
    const step = (a.w - 14) / 6
    antPath = `M${X(a.x + 7)},${Y(a.y + 4)}`
    for (let i = 0; i < 6; i++) {
      antPath += ` L${X(a.x + 7 + step * (i + 0.5))},${Y(a.y + 4)} L${X(a.x + 7 + step * (i + 0.5))},${Y(a.y + a.h - 6)}`
    }
  }

  const pinsSvg = []
  for (const p of pinmap.pins) {
    const cx = X(p.x)
    const cy = Y(p.y)
    const isLeft = isSideA(p)

    pinsSvg.push(
      `<g class="pin" data-pin="${p.id}">` +
        `<circle class="pad-ring" cx="${cx}" cy="${cy}" r="9"/>` +
        `<circle class="pad-hole" cx="${cx}" cy="${cy}" r="4.5"/>` +
        `<circle class="pad-hit" cx="${cx}" cy="${cy}" r="14" fill="transparent"/>` +
        `<line class="pad-lead" x1="${isLeft ? cx - 9 : cx + 9}" y1="${cy}" ` +
        `x2="${isLeft ? L - 10 : R + 10}" y2="${cy}"/>` +
        `</g>`
    )

    const tx = isLeft ? L - 16 : R + 16
    const anchor = isLeft ? 'end' : 'start'
    pinsSvg.push(
      `<text class="pad-label" x="${tx}" y="${cy + 1}" text-anchor="${anchor}">${p.silkscreen}</text>`
    )
    if (p.gpio != null) {
      pinsSvg.push(
        `<text class="pad-gpio" x="${tx}" y="${cy + 14}" text-anchor="${anchor}">GPIO${p.gpio}</text>`
      )
    }
  }

  const rect = (t, cls, extra = '') => {
    const d = lm[t]
    if (!d) return ''
    return `<rect class="${cls}" x="${X(d.x)}" y="${Y(d.y)}" width="${d.w}" height="${d.h}" rx="3" ${extra}/>`
  }

  const btns = pinmap.landmarks
    .filter((l) => l.type === 'button')
    .map(
      (b) =>
        `<rect class="btn" x="${X(b.x)}" y="${Y(b.y)}" width="${b.w}" height="${b.h}" rx="3"/>` +
        `<text class="silk dim" x="${X(b.x) + b.w / 2}" y="${Y(b.y) + b.h + 13}" text-anchor="middle">${b.label}</text>`
    )
    .join('\n  ')

  const chip = lm.chip
  const usb = lm['usb-c']

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${AW} ${AH}" class="board-svg" id="boardSvg">
  <style>
    .board-svg { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .pad-label { fill: var(--svg-label, #2c4438); font-size: 11.5px; font-weight: 600; letter-spacing: .2px; }
    .pad-gpio { fill: var(--svg-gpio, #617a6d); font-size: 9.5px; letter-spacing: .3px; }
    .pad-ring { fill: #c9a227; stroke: #7d6415; stroke-width: .8; }
    .pad-ring.aux { fill: #a8872a; }
    .pad-hole { fill: #0b120e; }
    .pad-lead { stroke: var(--svg-lead, rgba(125,154,138,.45)); stroke-width: 1; stroke-dasharray: 2 3; }
    .pin { cursor: pointer; }
    .pin:hover .pad-ring { fill: #ffd85e; }
    .silk { fill: #8fa89a; font-size: 10px; letter-spacing: .8px; }
    .silk.dim { fill: #6f8579; font-size: 9px; }
    .note { fill: var(--svg-note, #6f8076); font-size: 9.5px; letter-spacing: .4px; }
    .chip { fill: #15181b; stroke: #3a4046; stroke-width: 1; }
    .btn { fill: #2b3138; stroke: #454d55; stroke-width: 1; }
    .led-rgb { fill: #cfd3d8; stroke: #7e858c; stroke-width: .8; }
    .led-pwr { fill: #b5342f; stroke: #7d1f1c; stroke-width: .8; }
    .usbc-slot { fill: #22262b; stroke: #565d65; stroke-width: .8; }
    .pcb { stroke: none; }
    .board-svg .is-active .pad-ring { fill: #ffd85e; stroke: #fff6c9; }
    .board-svg .is-dim { opacity: .28; }
  </style>
  <defs>
    <linearGradient id="pcbGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1a2b22"/>
      <stop offset="100%" stop-color="#0f1d16"/>
    </linearGradient>
    <linearGradient id="metalGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#d3dae1"/>
      <stop offset="55%" stop-color="#96a1ac"/>
      <stop offset="100%" stop-color="#6d767f"/>
    </linearGradient>
  </defs>

  <rect class="pcb" x="${L}" y="${T}" width="${PW}" height="${PH}" rx="10" fill="url(#pcbGrad)"/>
  <rect x="${L}" y="${T}" width="${PW}" height="${PH}" rx="10" fill="none" stroke="#2c4a3a" stroke-width="1.4"/>

  <path d="${antPath}" fill="none" stroke="#b98a3c" stroke-width="2.6" stroke-linejoin="round" opacity="0.85"/>

  ${usb ? `<rect class="usbc" x="${X(usb.x)}" y="${Y(usb.y)}" width="${usb.w}" height="${usb.h}" rx="7" fill="url(#metalGrad)"/>
  <rect class="usbc-slot" x="${X(usb.x) + 16}" y="${Y(usb.y) + 14}" width="${usb.w - 32}" height="${usb.h - 28}" rx="5"/>` : ''}

  ${chip ? `<rect class="chip" x="${X(chip.x)}" y="${Y(chip.y)}" width="${chip.w}" height="${chip.h}" rx="4"/>` : ''}
  ${chip ? `<text class="silk" x="${X(chip.x) + chip.w / 2}" y="${Y(chip.y) + chip.h / 2 - 4}" text-anchor="middle">ESP32-S3</text>` : ''}
  ${chip ? `<text class="silk dim" x="${X(chip.x) + chip.w / 2}" y="${Y(chip.y) + chip.h / 2 + 12}" text-anchor="middle">FH4R2</text>` : ''}

  ${btns}

  ${rect('led-rgb', 'led-rgb')}
  ${rect('led-pwr', 'led-pwr')}
  ${lm['led-rgb'] ? `<text class="silk dim" x="${X(lm['led-rgb'].x) + lm['led-rgb'].w / 2}" y="${Y(lm['led-rgb'].y) - 6}" text-anchor="middle">RGB</text>` : ''}

  ${pinsSvg.join('\n  ')}

  <text class="note" x="${AW / 2}" y="${AH - 34}" text-anchor="middle">↑ USB-C 端 · 元件面朝观察者</text>
  <text class="note" x="${AW / 2}" y="${AH - 16}" text-anchor="middle">${part.name} · ${pinmap.source_note ?? ''}</text>
</svg>`
}

/* ---------------------------------------------------------------- *
 * 引脚图 · 物理对位渲染（机械数据是唯一真源）
 *
 * 和 ModelViewer.vue 的 pinAnchors 用同一套映射：
 *   mechanical.headers + pin_order → 每个 pin 在板上的真实 mm 坐标；
 * 再按 3D 顶视图方向画：x=0 端在上，y 大的那侧在左。
 * 这样 3D 标签、排针孔、安装孔、引脚图四者是同一组坐标，不会再各画各的。
 * ---------------------------------------------------------------- */
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const labelTextW = (s, fs) => [...String(s ?? '')].reduce((a, ch) => a + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? fs : fs * 0.62), 0)

function physicalPinAnchors(part, pinmap) {
  const mech = part.mechanical
  const hd = mech?.headers
  const o = mech?.outline
  if (!hd || !o || !pinmap?.pins?.length) return null
  const L = o.length_mm
  const W = o.width_mm
  const order = hd.pin_order ?? {}
  const aHigh = order.side_a_row !== 'low'
  const revA = !!order.side_a_reversed
  const revB = order.side_b_reversed != null ? !!order.side_b_reversed : revA
  const extras = hd.extra_groups ?? []
  const extraIds = new Set(extras.map((g) => g.id).filter(Boolean))
  const out = []
  const geomOf = (g, i, high, gi, r = 0) => {
    const gap = g.row_gap_mm ?? 2.54
    const rows = g.rows ?? (gi === 0 ? 2 : 1)
    const single = rows === 1
    const alongZ = g.along === 'z'
    let xm, ym
    if (alongZ) {
      ym = (g.first_z_mm ?? 0) + i * g.pitch_mm
      xm = single
        ? (g.first_x_mm ?? L / 2)
        : L / 2 + (g.group_offset_mm ?? 0) + (high ? gap / 2 : -gap / 2)
    } else {
      xm = (g.first_x_mm ?? 0) + i * g.pitch_mm
      if (single) ym = g.first_y_mm ?? W / 2
      else if (rows > 2) ym = (g.first_y_mm ?? W / 2) + ((rows - 1) / 2 - r) * gap
      else if (g.axis === 'y') ym = (g.first_y_mm ?? 0) + (high ? gap : 0)
      else ym = W / 2 + (g.group_offset_mm ?? 0) + (high ? gap / 2 : -gap / 2)
    }
    return { xm, ym }
  }
  // 主排针：沿用 side a/b + pin_order 的配对方式（跳过挂到 extra_groups 的脚）
  const rows = hd.rows ?? 2
  const single = rows === 1
  for (let r = 0; r < rows; r++) {
    const side = single ? hd.single_side ?? 'a' : r === 0 ? 'a' : 'b'
    const high = r === 0 ? aHigh : !aHigh
    const reverse = side === 'a' ? revA : revB
    const sidePins = pinmap.pins.filter((p) =>
      (side === 'a' ? p.side === 'a' || p.side === 'left' : p.side === 'b' || p.side === 'right') &&
      !extraIds.has(p.group)
    )
    for (let i = 0; i < hd.count; i++) {
      const pin = sidePins[reverse ? hd.count - 1 - i : i]
      if (!pin) return null
      const { xm, ym } = geomOf(hd, i, high, 0, r)
      out.push({ pin, xm, ym })
    }
  }
  const extraHoles = []
  for (const [gi, g] of extras.entries()) {
    const gid = g.id ?? `g${gi + 1}`
    const gRows = g.rows ?? 1
    const gPins = pinmap.pins.filter((p) => p.group === gid)
    const gRev = !!g.reverse
    const gSingle = gRows === 1
    for (let r = 0; r < gRows; r++) {
      const high = r === 0 ? (g.side_a_row !== 'low') : false
      for (let i = 0; i < g.count; i++) {
        const { xm, ym } = geomOf(g, i, high, 1, r)
        if (gPins.length === gRows * g.count) {
          const pin = gPins[gRev ? g.count - 1 - i : i + r * g.count]
          if (pin) out.push({ pin, xm, ym })
        } else {
          extraHoles.push({ xm, ym, d: g.drill_d_mm ?? 1.0 })
        }
      }
    }
  }
  return { anchors: out, extraHoles, L, W }
}

function svgPhysical(part, pinmap) {
  const mech = part.mechanical
  const geo = physicalPinAnchors(part, pinmap)
  if (!geo) return null
  const { L, W } = geo
  const extra = [
    ...(pinmap.extra_pins ?? []).map((p) => ({ pin: p, xm: p.x_mm, ym: p.y_mm, aux: true })),
    ...(geo.extraHoles ?? []).map((h) => ({ pin: {}, xm: h.xm, ym: h.ym, aux: true })),
  ]
  const anchors = [...geo.anchors, ...extra]
  const o = mech.outline
  const hd = mech.headers
  const gap = hd.row_gap_mm ?? 2.54

  // 比例：长板矮一点、小板大一点；统一保持 ~520px 板长，缩放到页面里再等比缩
  const S = Math.max(8, Math.min(20, 520 / L))
  // 先按标签估每侧要几列、每列多宽（P4 的 J1 两排都在同一条边，会排成两列标签）
  const subNeeded = anchors.some((a) => a.pin.gpio != null || a.pin.sub)
  const dense = gap * S < 23
  const fsLabel = dense ? 9.2 : 11.2
  const fsSub = 8.4
  const estimate = (a) => {
    const w1 = labelTextW(a.pin.silkscreen ?? a.pin.id, fsLabel)
    const sub = dense ? '' : a.pin.gpio != null ? `GPIO${a.pin.gpio}` : a.pin.sub ?? ''
    return { w1, w2: sub ? labelTextW(sub, fsSub) : 0, w: Math.max(w1, sub ? labelTextW(sub, fsSub) : 0) }
  }
  const colW = Math.ceil(Math.max(...anchors.map((a) => estimate(a).w), 16)) + 14

  const pinsU = anchors.map((a) => ({ ...a, u: (W - a.ym) * S, v: a.xm * S }))
  const centerU = (W * S) / 2
  const leftPins = pinsU.filter((a) => a.u < centerU)
  const rightPins = pinsU.filter((a) => a.u >= centerU)
  // 同一侧里，u 相近的算同一列；靠板边的列标签放最靠近板子
  const colsOf = (list, side) => {
    const vals = []
    for (const a of [...list].sort((p, q) => p.u - q.u)) {
      if (!vals.some((v) => Math.abs(v - a.u) < 3)) vals.push(a.u)
    }
    return side === 'left' ? vals.sort((a, b) => a - b) : vals.sort((a, b) => b - a)
  }
  const leftCols = colsOf(leftPins, 'left')
  const rightCols = colsOf(rightPins, 'right')
  // 沿板宽排的横排针（along:z）：标签直接贴在每个焊盘朝板内的一侧，不再硬分左右列甩到板外
  const horizontalRow = hd.along === 'z'
  const ml = horizontalRow ? 26 : 14 + Math.max(0, leftCols.length) * colW
  const mr = horizontalRow ? 26 : 14 + Math.max(0, rightCols.length) * colW
  const mt = 38
  const mb = 58
  const bw = W * S
  const bh = L * S
  const note1 = `俯视 · 元件面朝上 · 板框 ${L} × ${W} mm`
  const sourceName = mech.source?.name ?? 'mechanical'
  const note2 = `孔位/排针按机械数据：${sourceName}`
  const needW = Math.max(labelTextW(note1, 9.2), labelTextW(note2, 9.2)) + 28
  const AW = Math.max(Math.ceil(ml + bw + mr), Math.ceil(needW))
  const ox = ml + (AW - (ml + bw + mr)) / 2
  const AH = Math.ceil(mt + bh + mb)

  // 机械 mm → SVG：x=0 在上，y 大在左（与 3D 顶视图一致）
  const sx = (xm, ym) => [ox + (W - ym) * S, mt + xm * S]

  // 板框
  let boardSvg = ''
  if (o.shape === 'polygon' && Array.isArray(o.points) && o.points.length >= 3) {
    const pts = o.points.map(([x, y]) => sx(x, y).map((v) => v.toFixed(1)).join(',')).join(' ')
    boardSvg =
      `<polygon class="pcb" points="${pts}" fill="url(#pcbGrad)"/>` +
      `<polygon points="${pts}" fill="none" stroke="#2c4a3a" stroke-width="1.6"/>`
  } else {
    const rx = (o.corner_r_mm ?? 1.0) * S
    boardSvg =
      `<rect class="pcb" x="${ox.toFixed(1)}" y="${mt}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${rx.toFixed(1)}" fill="url(#pcbGrad)"/>` +
      `<rect x="${ox.toFixed(1)}" y="${mt}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${rx.toFixed(1)}" fill="none" stroke="#2c4a3a" stroke-width="1.6"/>`
  }

  // 安装孔（真实位置 + 孔径）
  const holeSvg = (mech.mount_holes ?? []).map((h) => {
    const [cx, cy] = sx(h.x, h.y)
    const r = Math.max(2.2, (h.d / 2) * S)
    const rr = r + Math.max(2, 0.28 * S)
    return (
      `<g class="mount-hole" data-mount-hole="${xmlEsc(h.label ?? '')}">` +
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rr.toFixed(1)}" fill="rgba(201,162,39,.30)" stroke="#c9a227" stroke-width="${Math.max(1, 0.14 * S).toFixed(1)}"/>` +
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="#0b120e" stroke="#7d6415" stroke-width=".8"/>` +
      `</g>`
    )
  })

  // 排针孔：位置严格取同一套 pinAnchors
  const drill = hd.drill_d_mm ?? 1.0
  const pitchPx = (hd.pitch_mm ?? 2.54) * S
  const ringR = Math.min(Math.max(3.2, 0.82 * S), pitchPx * 0.4)
  const holeR = Math.min(Math.max(1.6, (drill / 2) * S), ringR * 0.55)
  const padSvg = []
  const labels = { left: [], right: [], inside: [] }
  for (const a of pinsU) {
    const [cx, cy] = [ox + a.u, mt + a.v]
    padSvg.push(
      (a.aux
        ? `<g class="pad-static">` +
          `<circle class="pad-ring aux" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${ringR.toFixed(1)}"/>` +
          `<circle class="pad-hole" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${holeR.toFixed(1)}"/>` +
          `</g>`
        : `<g class="pin" data-pin="${xmlEsc(a.pin.id)}">` +
          `<circle class="pad-ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${ringR.toFixed(1)}"/>` +
          `<circle class="pad-hole" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${holeR.toFixed(1)}"/>` +
          `<circle class="pad-hit" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${Math.max(ringR + 5, pitchPx * 0.46).toFixed(1)}" fill="transparent"/>` +
          `</g>`)
    )
    if (a.aux && !a.pin.silkscreen && !a.pin.id) continue
    const label = String(a.pin.silkscreen ?? a.pin.id)
    const sub = a.pin.gpio != null ? `GPIO${a.pin.gpio}` : a.pin.sub ?? ''
    if (horizontalRow) {
      // 板框上/下沿的横排：丝印朝板内；左右侧边的附加孔位（OUT1/2 等）改为水平朝板内写，避免上下字叠在一起
      const onEdgeRow = a.xm < L * 0.28 || a.xm > L * 0.72
      if (!onEdgeRow) {
        const leftSide = a.u < bw * 0.5
        const tx = leftSide ? cx + ringR + 5 : cx - ringR - 5
        const anchor = leftSide ? 'start' : 'end'
        const subFit = sub && labelTextW(sub, fsSub) <= Math.max(30, pitchPx - 6) ? sub : ''
        labels.inside.push(
          `<text class="pad-label pad-label-in" x="${tx.toFixed(1)}" y="${(cy + 3).toFixed(1)}" text-anchor="${anchor}" style="font-size:${fsLabel}px">${xmlEsc(label)}</text>` +
            (subFit ? `<text class="pad-gpio pad-gpio-in" x="${tx.toFixed(1)}" y="${(cy + 13).toFixed(1)}" text-anchor="${anchor}" style="font-size:${fsSub}px">${xmlEsc(subFit)}</text>` : '')
        )
        continue
      }
      const inward = a.xm < L / 2 ? 1 : -1
      const ly = cy + inward * (ringR + 18)
      const sy = cy + inward * (ringR + 30)
      // 横排每列只有 2.54mm 宽，副行放不下就省略，避免相邻脚文字叠在一起
      const subFit = sub && labelTextW(sub, fsSub) <= Math.max(30, pitchPx - 6) ? sub : ''
      labels.inside.push(
        `<text class="pad-label pad-label-in" x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" style="font-size:${fsLabel}px">${xmlEsc(label)}</text>` +
          (subFit
            ? `<text class="pad-gpio pad-gpio-in" x="${cx.toFixed(1)}" y="${sy.toFixed(1)}" text-anchor="middle" style="font-size:${fsSub}px">${xmlEsc(subFit)}</text>`
            : '')
      )
      continue
    }
    const side = a.u < centerU ? 'left' : 'right'
    const cols = side === 'left' ? leftCols : rightCols
    let rank = cols.findIndex((v) => Math.abs(v - a.u) < 3)
    if (rank < 0) rank = 0
    const tx = side === 'left' ? ox - 12 - rank * colW : ox + bw + 12 + rank * colW
    const anchor = side === 'left' ? 'end' : 'start'
    labels[side].push(
      `<text class="pad-label" x="${tx.toFixed(1)}" y="${(cy + (sub ? -1 : 3)).toFixed(1)}" text-anchor="${anchor}" style="font-size:${fsLabel}px">${xmlEsc(label)}</text>` +
        (sub
          ? `<text class="pad-gpio" x="${tx.toFixed(1)}" y="${(cy + 10).toFixed(1)}" text-anchor="${anchor}" style="font-size:${fsSub}px">${xmlEsc(sub)}</text>`
          : '')
    )
  }

  const topNote = pinmap.layout?.top_note ?? `${part.name} · x=0 端`
  const bottomNote = pinmap.layout?.bottom_note ?? ''
  const fy = mt + bh
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${AW} ${AH}" class="board-svg" id="boardSvg" data-geom="mech">
  <style>
    .board-svg { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: transparent; }
    .pad-label { fill: var(--svg-label, #2c4438); font-weight: 600; letter-spacing: .2px; }
    .pad-gpio { fill: var(--svg-gpio, #617a6d); letter-spacing: .2px; }
    .pad-label-in { fill: var(--svg-label-in, #eaf2ec); }
    .pad-gpio-in { fill: var(--svg-gpio-in, #9db5a6); }
    .pad-ring { fill: #c9a227; stroke: #7d6415; stroke-width: .8; }
    .pad-hole { fill: #0b120e; }
    .pin { cursor: pointer; }
    .pin:hover .pad-ring { fill: #ffd85e; }
    .note { fill: var(--svg-note, #6f8076); font-size: 9.2px; letter-spacing: .3px; }
    .edge-note { fill: var(--svg-label, #2c4438); font-size: 10px; font-weight: 600; letter-spacing: .5px; }
    .board-svg .is-active .pad-ring { fill: #ffd85e; stroke: #fff6c9; }
    .board-svg .is-dim { opacity: .28; }
  </style>
  <defs>
    <linearGradient id="pcbGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1a2b22"/>
      <stop offset="100%" stop-color="#0f1d16"/>
    </linearGradient>
  </defs>

  ${boardSvg}
  ${holeSvg.join('\n  ')}
  ${padSvg.join('\n  ')}
  ${labels.inside.join('\n  ')}
  ${labels.left.join('\n  ')}
  ${labels.right.join('\n  ')}

  <text class="edge-note" x="${AW / 2}" y="18" text-anchor="middle">↑ ${xmlEsc(topNote)}</text>
  ${bottomNote ? `<text class="edge-note" x="${AW / 2}" y="${(fy + 18).toFixed(1)}" text-anchor="middle">↓ ${xmlEsc(bottomNote)}</text>` : ''}
  ${bottomNote && bottomNote.length > 8 ? '' : ''}
  <text class="note" x="${AW / 2}" y="${AH - 28}" text-anchor="middle">${xmlEsc(note1)}</text>
  <text class="note" x="${AW / 2}" y="${AH - 12}" text-anchor="middle">${xmlEsc(note2)}</text>
</svg>`
}

/* ---------------------------------------------------------------- *
 * 引脚图 · 通用渲染
 *
 * 只吃 layout + pins，坐标自己算：
 *   layout.type = single  一排（模块的排针，多在板下沿）
 *   layout.type = dual    两组（开发板两侧），horizontal 时改成上下两组
 * ---------------------------------------------------------------- */
function svgGeneric(part, pinmap) {
  const lay = pinmap.layout ?? { type: 'single' }
  const pins = pinmap.pins ?? []
  const S = lay.px_per_mm ?? 10
  const pitch = (lay.pitch_mm ?? 2.54) * S
  const bd = pinmap.board ?? {}
  const bw = (bd.width_mm ?? part.dimensions?.width ?? 20) * S
  const bh = (bd.height_mm ?? part.dimensions?.length ?? 20) * S

  const groupA = pins.filter((p) => isSideA(p))
  const groupB = pins.filter((p) => isSideB(p))
  const horizontal = !!lay.horizontal
  const rectPad = lay.pad === 'rect'

  // 边距按标签长度估：留够就自动缩，不留就会被裁
  const silkLen = Math.max(...pins.map((p) => String(p.silkscreen ?? p.id).length), 2)
  const gpioLen = Math.max(...pins.map((p) => (p.gpio != null ? 5 : 0)), 0)
  // 9px 字号下汉字约 9px、半角约 5.4px
  const textW = (s) =>
    [...String(s ?? '')].reduce((a, ch) => a + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 9 : 5.4), 0)
  // 边距要同时容下丝印和副行：副行（如 "2.5–13.5V"）常常比丝印还长，只按丝印算会被裁
  const labelMaxW = Math.max(
    ...pins.map((p) => Math.max(textW(p.silkscreen ?? p.id), p.gpio != null ? 34 : textW(p.sub)))
  )
  const mx = horizontal ? Math.max(34, Math.round(silkLen * 6.4) + 16) : Math.max(
    Math.round(silkLen * 6.6) + 20,
    Math.round(gpioLen * 5.6) + 20,
    Math.round(labelMaxW) + 20
  )
  const mt = 26

  // 脚距不够写两行字就只写丝印，别硬挤成一片糊
  // 双列时纵向空间宽松，脚距 19.5px 就够写副行；单排是横向挤，副行要 34px 才放得下
  const dense = !horizontal && (lay.type === "dual" ? pitch < 19.5 : pitch < 34)
  const hasSub = !horizontal && !dense && pins.some((p) => p.gpio != null || p.sub)
  // 单排脚距太密时隔一个错行，底部要给到第二行的高度
  const singleStagger = !horizontal && lay.type !== 'dual' && pitch < 34
  const staggerDepth = singleStagger ? 34 : 18

  // 底部留白 = 标签行 + 副行 + 说明行。写死 44 时标签和说明会叠在一起。
  const mb = horizontal
    ? Math.round(silkLen * 5) + 34
    : staggerDepth + 12 + (hasSub ? 12 : 0) + (pinmap.source_note || pinmap.layout?.direction_note ? 32 : 18)

  // 底部两行说明容易比板子宽，画布至少要和最长那行字一样宽，否则两端被裁。
  // 9px 字号下汉字约 9px、半角约 5.4px，按字符类别累计才准。
  const noteW = Math.max(textW(pinmap.source_note), textW(lay.direction_note))
  const W = Math.max(bw + mx * 2, Math.round(noteW) + 28)
  const H = bh + mt + mb
  const L = (W - bw) / 2
  const T = mt
  const R = L + bw
  const B = mt + bh

  // 坐标按"原始 pins 下标"定位：左右两列都有 GND，用 id 当 key 会互相覆盖
  const pos = []
  const put = (p, xy) => { pos[pins.indexOf(p)] = xy }
  const at = (i) => pos[i]

  if (horizontal) {
    // 上下两组：a 沿上边、b 沿下边
    const rowY = (n, top) => (top ? T + 10 : B - 10)
    groupA.forEach((p, i) => {
      const start = L + bw / 2 - ((groupA.length - 1) / 2) * pitch
      put(p, [start + i * pitch, rowY(groupA.length, true)])
    })
    groupB.forEach((p, i) => {
      const start = L + bw / 2 - ((groupB.length - 1) / 2) * pitch
      put(p, [start + i * pitch, rowY(groupB.length, false)])
    })
  } else if (lay.type === 'dual') {
    /**
     * 左右两列。
     * 默认铺满整条边；但像 NRF24L01 那种 2×4 排针只占板子一端，
     * 可以用 layout.span_mm（排针占多高）+ anchor（start/center/end）+ column_x（两列在板宽上的位置）缩进去。
     */
    const span = lay.span_mm ? lay.span_mm * S : (Math.max(groupA.length, groupB.length) - 1) * pitch
    const anchor = lay.anchor ?? 'center'
    const y0 =
      anchor === 'start' ? T + 10 : anchor === 'end' ? B - 10 - span : T + (bh - span) / 2
    const colY = (i, n) => (n <= 1 ? y0 + span / 2 : y0 + (span / (n - 1)) * i)
    const colX = lay.column_x ?? [null, null]
    const ax = colX[0] != null ? L + bw * colX[0] : L + 9
    const bx = colX[1] != null ? L + bw * colX[1] : R - 9
    groupA.forEach((p, i) => put(p, [ax, colY(i, groupA.length)]))
    groupB.forEach((p, i) => put(p, [bx, colY(i, groupB.length)]))
  } else {
    // 单排：下沿一排，居中
    const start = L + bw / 2 - ((pins.length - 1) / 2) * pitch
    pins.forEach((p, i) => put(p, [start + i * pitch, B - 12]))
  }

  const padSvg = []
  // 单排针：先垫一条深色排针本体，不然 3 根针孤零零挂在空板上看着像没画完
  if (!horizontal && lay.type !== 'dual' && pins.length > 1) {
    const firstX = at(0)[0]
    const lastX = at(pins.length - 1)[0]
    padSvg.push(
      `<rect class="header-body" x="${Math.min(firstX, lastX) - 10}" y="${B - 20}" width="${Math.abs(lastX - firstX) + 20}" height="16" rx="2" fill="#43474e" stroke="#6b7078" stroke-width="1"/>`
    )
  }
  pins.forEach((p, idx) => {
    const [cx, cy] = at(idx)
    const shape = rectPad
      ? `<rect class="pad-rect" x="${cx - 6}" y="${cy - 8}" width="12" height="16" rx="2"/>`
      : `<circle class="pad-ring" cx="${cx}" cy="${cy}" r="8"/><circle class="pad-hole" cx="${cx}" cy="${cy}" r="4"/>`
    padSvg.push(
      `<g class="pin" data-pin="${p.id}">` +
        shape +
        `<circle class="pad-hit" cx="${cx}" cy="${cy}" r="13" fill="transparent"/>` +
        `</g>`
    )
  })

  const labelSvg = []
  pins.forEach((p, idx) => {
    const [cx, cy] = pos[idx]
    const text = String(p.silkscreen ?? p.id)
    const sub = dense ? '' : p.gpio != null ? `GPIO${p.gpio}` : (p.sub ?? '')

    if (horizontal) {
      const top = isSideA(p)
      const ty = top ? cy - 16 : cy + 24
      labelSvg.push(
        `<text class="pad-label" x="${cx}" y="${ty}" text-anchor="middle">${text}</text>` +
          (sub ? `<text class="pad-gpio" x="${cx}" y="${top ? ty - 12 : ty + 12}" text-anchor="middle">${sub}</text>` : '')
      )
    } else if (lay.type === 'dual') {
      const isLeft = isSideA(p)
      const tx = isLeft ? L - 14 : R + 14
      const anchor = isLeft ? 'end' : 'start'
      labelSvg.push(
        `<text class="pad-label" x="${tx}" y="${cy + 1}" text-anchor="${anchor}">${text}</text>` +
          (sub ? `<text class="pad-gpio" x="${tx}" y="${cy + 13}" text-anchor="${anchor}">${sub}</text>` : '')
      )
    } else {
      // 单排：标签在板下，脚距太密就隔一个错行
      const stagger = singleStagger && idx % 2 === 1
      const ty = B + (stagger ? 34 : 18)
      labelSvg.push(
        `<text class="pad-label" x="${cx}" y="${ty}" text-anchor="middle">${text}</text>` +
          (sub ? `<text class="pad-gpio" x="${cx}" y="${ty + 11}" text-anchor="middle">${sub}</text>` : '')
      )
    }
  })

  const note = pinmap.source_note ?? ''
  const dirText = lay.direction_note ?? ''

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="board-svg" id="boardSvg">
  <style>
    .board-svg { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .pad-label { fill: var(--svg-label, #2c4438); font-size: 10px; font-weight: 600; letter-spacing: .2px; }
    .pad-gpio { fill: var(--svg-gpio, #617a6d); font-size: 8.5px; letter-spacing: .2px; }
    .pad-ring { fill: #c9a227; stroke: #7d6415; stroke-width: .8; }
    .pad-hole { fill: #0b120e; }
    .pad-rect { fill: #c9a227; stroke: #7d6415; stroke-width: .8; }
    .pin { cursor: pointer; }
    .pin:hover .pad-ring, .pin:hover .pad-rect { fill: #ffd85e; }
    .silk { fill: #8fa89a; font-size: 9.5px; letter-spacing: .6px; }
    .note { fill: var(--svg-note, #6f8076); font-size: 9px; letter-spacing: .3px; }
    .board-svg .is-active .pad-ring, .board-svg .is-active .pad-rect { fill: #ffd85e; stroke: #fff6c9; }
    .board-svg .is-dim { opacity: .28; }
  </style>
  <defs>
    <linearGradient id="pcbGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1a2b22"/>
      <stop offset="100%" stop-color="#0f1d16"/>
    </linearGradient>
    <linearGradient id="compGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#3a4149"/>
      <stop offset="100%" stop-color="#20262c"/>
    </linearGradient>
  </defs>

  <rect class="pcb" x="${L}" y="${T}" width="${bw}" height="${bh}" rx="8" fill="url(#pcbGrad)"/>
  <rect x="${L}" y="${T}" width="${bw}" height="${bh}" rx="8" fill="none" stroke="#2c4a3a" stroke-width="1.3"/>

  <!-- 板上元件区：只画一块占位，别假装画出了真实布局 -->
  <rect x="${L + bw * 0.16}" y="${T + bh * 0.18}" width="${bw * 0.68}" height="${bh * 0.52}" rx="5" fill="url(#compGrad)" opacity="0.55"/>
  <text class="silk" x="${L + bw / 2}" y="${T + bh * 0.18 + bh * 0.30}" text-anchor="middle">${(part.name ?? '').slice(0, Math.max(6, Math.floor((bw * 0.6) / 6)))}</text>
  ${bd.orientation && !String(part.name ?? '').includes(bd.orientation) && !String(bd.orientation).includes(String(part.name ?? '').slice(0, 22))
    ? `<text class="silk" x="${L + bw / 2}" y="${T + bh * 0.18 + bh * 0.30 + 14}" text-anchor="middle">${bd.orientation}</text>`
    : ''}

  ${padSvg.join('\n  ')}
  ${labelSvg.join('\n  ')}

  ${dirText ? `<text class="note" x="${W / 2}" y="${H - 20}" text-anchor="middle">${dirText}</text>` : ''}
  <text class="note" x="${W / 2}" y="${H - 6}" text-anchor="middle">${note}</text>
</svg>`
}

/* ---------------------------------------------------------------- *
 * GLB 构建
 * 轴约定：X = length，Y = height，Z = width（与 dimensions 一一对应）
 * ---------------------------------------------------------------- */

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

function boxMesh(at, size) {
  const [cx, cy, cz] = at
  const x = size[0] / 2
  const y = size[1] / 2
  const z = size[2] / 2
  const faces = [
    [[1, 0, 0], [[x, -y, -z], [x, -y, z], [x, y, z], [x, y, -z]]],
    [[-1, 0, 0], [[-x, -y, z], [-x, -y, -z], [-x, y, -z], [-x, y, z]]],
    [[0, 1, 0], [[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z]]],
    [[0, -1, 0], [[-x, -y, z], [x, -y, z], [x, -y, -z], [-x, -y, -z]]],
    [[0, 0, 1], [[-x, -y, z], [-x, y, z], [x, y, z], [x, -y, z]]],
    [[0, 0, -1], [[x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, -z]]],
  ]
  const pos = []
  const nor = []
  const idx = []
  for (const [n, quad] of faces) {
    const base = pos.length / 3
    for (const v of quad) {
      pos.push(v[0] + cx, v[1] + cy, v[2] + cz)
      nor.push(n[0], n[1], n[2])
    }
    // 绕序必须从外面看是逆时针，否则背面剔除会把顶面/侧面剔掉，只剩内壁发暗
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
  }
  return { pos, nor, idx }
}

/** 圆柱：轴可选 x/y/z，用扇形近似端盖。电机、蜂鸣器、电解电容都靠它 */
function cylMesh(at, r, h, axis = 'y', seg = 28) {
  const D = axis === 'z' ? [0, 0, 1] : axis === 'x' ? [1, 0, 0] : [0, 1, 0]
  const U = axis === 'x' ? [0, 1, 0] : [1, 0, 0]
  const V = cross(D, U)
  const half = h / 2
  const pos = []
  const nor = []
  const idx = []

  const pt = (a, s) => {
    const c = Math.cos(a)
    const sn = Math.sin(a)
    return [
      at[0] + D[0] * half * s + U[0] * c * r + V[0] * sn * r,
      at[1] + D[1] * half * s + U[1] * c * r + V[1] * sn * r,
      at[2] + D[2] * half * s + U[2] * c * r + V[2] * sn * r,
    ]
  }
  const nrm = (a) => [U[0] * Math.cos(a) + V[0] * Math.sin(a), U[1] * Math.cos(a) + V[1] * Math.sin(a), U[2] * Math.cos(a) + V[2] * Math.sin(a)]

  // 侧面
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2
    const a1 = ((i + 1) / seg) * Math.PI * 2
    const base = pos.length / 3
    for (const [a, s] of [[a0, -1], [a0, 1], [a1, 1], [a1, -1]]) {
      pos.push(...pt(a, s))
      nor.push(...nrm(a))
    }
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
  }

  // 两个端盖
  for (const s of [-1, 1]) {
    const n = s > 0 ? D : [-D[0], -D[1], -D[2]]
    const cb = pos.length / 3
    const c = pt(0, s)
    pos.push(...c)
    nor.push(...n)
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2
      pos.push(...pt(a, s))
      nor.push(...n)
    }
    for (let i = 0; i < seg; i++) {
      if (s > 0) idx.push(cb, cb + 1 + i, cb + 2 + i)
      else idx.push(cb, cb + 2 + i, cb + 1 + i)
    }
  }

  return { pos, nor, idx }
}

/* ---------------------------------------------------------------- *
 * 机械真值层（mechanical）→ 带通孔的 PCB
 *
 * 为什么单开一层：box/cyl 拼出来的板子只能看，不能拿去开工装。
 * 工装真正要的是两件事 —— 板框轮廓、孔位。所以孔的坐标单独按图纸录
 * （原点在板子左下角、Y 朝上，跟图纸一个方向），3D 按这份数据开真孔，
 * DXF 也从同一份数据导出。两边不会各说各话。
 * ---------------------------------------------------------------- */

/** 圆角矩形外框，逆时针（在 X-Z 平面里看） */
function roundedRect(L, W, r, seg = 8) {
  const hx = L / 2
  const hz = W / 2
  const rr = Math.max(0, Math.min(r, hx, hz))
  const corners = [
    [hx - rr, hz - rr, 0],
    [-hx + rr, hz - rr, Math.PI / 2],
    [-hx + rr, -hz + rr, Math.PI],
    [hx - rr, -hz + rr, -Math.PI / 2],
  ]
  const pts = []
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2)
      pts.push([cx + Math.cos(a) * rr, cz + Math.sin(a) * rr])
    }
  }
  return pts
}

/** 孔的轮廓环，顺时针（earcut 要求孔与外框反向） */
function holeRing(x, z, d, seg = 20) {
  const r = d / 2
  const pts = []
  for (let i = 0; i < seg; i++) {
    const a = -(i / seg) * Math.PI * 2
    pts.push([x + Math.cos(a) * r, z + Math.sin(a) * r])
  }
  return pts
}

/**
 * 图纸坐标（左下角原点、Y 朝上）→ 模型坐标（板心原点、Z = 板宽方向）。
 * 保留一个方向不变的映射，DXF 导出时才能原样还原。
 */
/**
 * 板框外形环（模型坐标）。默认圆角矩形；`shape: polygon` 时按图纸顶点走，
 * 缺角、外凸的接口座都能照原样出，不用拿圆角矩形糊。
 */
function outlineRing(mech) {
  const o = mech.outline
  const L = o.length_mm
  const W = o.width_mm
  if (o.shape === 'polygon' && Array.isArray(o.points) && o.points.length >= 3) {
    return o.points.map(([x, y]) => [x - L / 2, y - W / 2])
  }
  return roundedRect(L, W, o.corner_r_mm ?? 1.0)
}

function mechToModel(mech) {
  const L = mech.outline.length_mm
  const W = mech.outline.width_mm
  const dx = (x) => x - L / 2
  const dz = (y) => y - W / 2

  const holes = []
  for (const h of mech.mount_holes ?? []) {
    holes.push({ x: dx(h.x), z: dz(h.y), d: h.d, kind: 'mount', label: h.label ?? '安装孔' })
  }
  const hd = mech.headers
  if (hd && hd.count) {
    for (const [gi, g] of [hd, ...(hd.extra_groups ?? [])].entries()) {
      const gap = g.row_gap_mm ?? 2.54
      const drill = g.drill_d_mm ?? 1.0
      const rows = g.rows ?? (gi === 0 ? 2 : 1)
      // 排针的摆法有三种，都在这一个循环里出：
      //   along: x（默认）—— 脚沿板长排，两排分在宽度两侧（DevKit 这类）
      //   along: z        —— 脚沿板宽排，两排分在长度两侧（ESP32-CAM、2×8 这类窄板）
      //   rows: 1         —— 单排贴一条边，位置由 first_y（along x）或 first_x（along z）给
      // axis: y 是更早的写法（Pico/Nano），语义等于"along x + 单排起点 first_y"，保留兼容。
      const alongZ = g.along === 'z'
      const single = rows === 1
      const gid = gi === 0 ? '__main' : g.id ?? `g${gi}`
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < g.count; i++) {
          let px
          let py
          if (alongZ) {
            py = (g.first_z_mm ?? 0) + i * g.pitch_mm
            px = single
              ? (g.first_x_mm ?? L / 2)
              : L / 2 + (g.group_offset_mm ?? 0) + (r === 0 ? gap / 2 : -gap / 2)
          } else {
            px = g.first_x_mm + i * g.pitch_mm
            if (single) py = g.first_y_mm ?? W / 2
            else if (rows > 2) py = (g.first_y_mm ?? W / 2) + ((rows - 1) / 2 - r) * gap
            else if (g.axis === 'y') py = g.first_y_mm + (r === 0 ? 0 : gap)
            else py = W / 2 + (g.group_offset_mm ?? 0) + (r === 0 ? gap / 2 : -gap / 2)
          }
          holes.push({
            x: dx(px),
            z: dz(py),
            d: drill,
            kind: 'pin',
            group: gid,
            label: `排针孔 ${gid === '__main' ? (r === 0 ? 'A' : 'B') : gid + '-'}${i + 1}`,
          })
        }
      }
    }
  }
  return { L, W, T: mech.thickness_mm ?? 1.6, holes }
}

/** 带通孔的板体：上下两个被孔切开的面 + 外壁 + 孔内壁 */
function pcbMesh(mech) {
  const { L, W, T, holes } = mechToModel(mech)
  const top = T / 2
  const bot = -T / 2
  const outer = outlineRing(mech)

  const rings = [outer, ...holes.map((h) => holeRing(h.x, h.z, h.d))]
  const flat = []
  const holeStarts = []
  rings.forEach((ring, i) => {
    if (i) holeStarts.push(flat.length / 2)
    for (const [x, z] of ring) flat.push(x, z)
  })
  const tris = earcut(flat, holeStarts, 2)

  const pos = []
  const nor = []
  const idx = []
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const norm = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1
    return [v[0] / l, v[1] / l, v[2] / l]
  }
  // 绕序按期望法线自动定：算错了 GLTF 会剔掉正面只剩内壁发暗，踩过这个坑
  const pushTri = (a, b, c, n) => {
    const nn = cross(sub(b, a), sub(c, a))
    const flip = nn[0] * n[0] + nn[1] * n[1] + nn[2] * n[2] < 0
    const base = pos.length / 3
    for (const v of flip ? [a, c, b] : [a, b, c]) {
      pos.push(v[0], v[1], v[2])
      nor.push(n[0], n[1], n[2])
    }
    idx.push(base, base + 1, base + 2)
  }
  const pushQuad = (a, b, c, d, n) => {
    pushTri(a, b, c, n)
    pushTri(a, c, d, n)
  }

  for (let i = 0; i < tris.length; i += 3) {
    const p = (k) => {
      const j = tris[i + k] * 2
      return [flat[j], flat[j + 1]]
    }
    const [a, b, c] = [p(0), p(1), p(2)]
    pushTri([a[0], top, a[1]], [b[0], top, b[1]], [c[0], top, c[1]], [0, 1, 0])
    pushTri([a[0], bot, a[1]], [b[0], bot, b[1]], [c[0], bot, c[1]], [0, -1, 0])
  }

  // 外壁
  for (let i = 0; i < outer.length; i++) {
    const p0 = outer[i]
    const p1 = outer[(i + 1) % outer.length]
    const dx = p1[0] - p0[0]
    const dz = p1[1] - p0[1]
    const n = norm([dz, 0, -dx])
    pushQuad([p0[0], bot, p0[1]], [p1[0], bot, p1[1]], [p1[0], top, p1[1]], [p0[0], top, p0[1]], n)
  }

  // 孔内壁（法线朝孔心，从上面看进去才不是一片黑）
  for (const h of holes) {
    const ring = holeRing(h.x, h.z, h.d)
    for (let i = 0; i < ring.length; i++) {
      const p0 = ring[i]
      const p1 = ring[(i + 1) % ring.length]
      const n = norm([h.x - (p0[0] + p1[0]) / 2, 0, h.z - (p0[1] + p1[1]) / 2])
      pushQuad([p0[0], bot, p0[1]], [p1[0], bot, p1[1]], [p1[0], top, p1[1]], [p0[0], top, p0[1]], n)
    }
  }

  return { pos, nor, idx, holes }
}

/**
 * 孔口的铜环：真实 PCB 上每个通孔周围都有一圈镀铜焊盘，
 * 只挖孔不铺铜，顶视图看过去是一排黑洞，跟实物差得远。
 * 环宽按常规取：排针孔 0.4mm 单边、安装孔 0.8mm 单边（图纸未标，属推定）。
 */
function padRingMesh(mech, segments = 24) {
  const { T, holes } = mechToModel(mech)
  const pos = []
  const nor = []
  const idx = []
  const lift = 0.035
  const push = (p, n) => {
    pos.push(p[0], p[1], p[2])
    nor.push(n[0], n[1], n[2])
  }
  const quad = (a, b, c, d, n) => {
    const base = pos.length / 3
    for (const v of [a, b, c, d]) push(v, n)
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  for (const h of holes) {
    const band = h.kind === 'mount' ? 0.8 : 0.4
    const ri = h.d / 2
    const ro = ri + band
    for (let s2 = 0; s2 < segments; s2++) {
      const t0 = (s2 / segments) * Math.PI * 2
      const t1 = ((s2 + 1) / segments) * Math.PI * 2
      const p = (r, t, y) => [h.x + Math.cos(t) * r, y, h.z + Math.sin(t) * r]
      // 顶面（法线 +Y）与底面（-Y）各一圈
      quad(
        p(ri, t0, T / 2 + lift), p(ro, t0, T / 2 + lift),
        p(ro, t1, T / 2 + lift), p(ri, t1, T / 2 + lift), [0, 1, 0]
      )
      quad(
        p(ri, t1, -T / 2 - lift), p(ro, t1, -T / 2 - lift),
        p(ro, t0, -T / 2 - lift), p(ri, t0, -T / 2 - lift), [0, -1, 0]
      )
    }
  }
  return { pos, nor, idx }
}

/** 板框 + 孔位 → DXF（R12，能被 Fusion / AutoCAD / 激光切割软件直接读） */
function pcbDxf(part) {
  const mech = part.mechanical
  const { L, W, holes } = mechToModel(mech)
  const outer = outlineRing(mech)
  const out = []
  const put = (...rows) => out.push(...rows.flat())
  put('0', 'SECTION', '2', 'ENTITIES')
  const toDxf = ([x, z]) => [x + L / 2, z + W / 2]
  for (let i = 0; i < outer.length; i++) {
    const a = toDxf(outer[i])
    const b = toDxf(outer[(i + 1) % outer.length])
    put('0', 'LINE', '8', 'BOARD_OUTLINE', '10', a[0].toFixed(3), '20', a[1].toFixed(3), '11', b[0].toFixed(3), '21', b[1].toFixed(3))
  }
  for (const h of holes) {
    put(
      '0', 'CIRCLE', '8', h.kind === 'mount' ? 'MOUNT_HOLE' : 'PIN_HOLE',
      '10', (h.x + L / 2).toFixed(3), '20', (h.z + W / 2).toFixed(3), '40', (h.d / 2).toFixed(3)
    )
  }
  put('0', 'ENDSEC', '0', 'EOF')
  return out.join('\n') + '\n'
}

/** 多个网格拼成一个：30 根排针不用各占一个 primitive */
function mergeMeshes(list) {
  const pos = []
  const nor = []
  const idx = []
  for (const m of list) {
    const base = pos.length / 3
    for (let i = 0; i < m.pos.length; i++) pos.push(m.pos[i])
    for (let i = 0; i < m.nor.length; i++) nor.push(m.nor[i])
    for (const i of m.idx) idx.push(i + base)
  }
  return { pos, nor, idx }
}

/**
 * 材质口径：把"高金属度 + 低粗糙度"的组合收一收。
 * 这类参数在白色环境贴图下反射出来是一片纯白，金属罩、USB 壳看着就跟板子和背景糊在一起，
 * 分不出器件边界。0.7 / 0.4 仍看得出是金属，但边缘有明暗，顶视图不再发白。
 */
const clampMetal = (v) => Math.min(Math.max(v ?? 0.2, 0), 0.45)
const clampRough = (v) => Math.max(Math.min(v ?? 0.6, 1), 0.4)

/** sRGB(显示色) → 线性值。glTF 的 baseColorFactor 要的是线性值 */
const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))

/**
 * 材质出口：金属度封顶 + 粗糙度设下限。
 *
 * part.yaml 里的 color 是"显示色"（和网页色板一致），但 GLB 的 baseColorFactor
 * 按 glTF 规范是线性值。早先把显示色原样写进去，等于做了一次 gamma 提亮：
 * 红板 (0.72,0.16,0.15) 出图成了粉红、蓝板成浅蓝、黑板成中灰 —— 颜色全是"发虚"的。
 * 这里先按显示色做暗部托底，再转线性写进 GLB。
 *
 * 暗部托底：黑 PCB/黑塑胶的显示色只有 0.03~0.10，转线性后接近 0，
 * 光照一压就是一片死黑，器件轮廓全丢。在显示色里抬到 0.13~0.19 的炭灰档，
 * 颜色关系不变，但板子上能看出明暗和结构。
 */
function normMat(color = [0.5, 0.5, 0.5], metallic = 0.2, roughness = 0.6) {
  const m = clampMetal(metallic)
  let c = color.map((v) => Math.min(1, Math.max(0, v)))
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  if (lum < 0.16) c = c.map((v) => Math.round((0.125 + v * 0.72) * 1000) / 1000)
  return {
    color: c.map((v) => Math.round(srgbToLinear(v) * 10000) / 10000),
    metallic: m,
    roughness: clampRough(roughness),
  }
}

/** 传感器件的排针塑壳：直接由 mechanical.headers 的锚点聚类生成，保证塑壳/针/焊盘/脚标同源 */
function autoHeaderGeometry(part) {
  const hd = part?.mechanical?.headers
  if (!hd?.count || !part.mechanical.outline) return []
  const { holes, T } = mechToModel(part.mechanical)
  const pins = holes.filter((h) => h.kind === 'pin')
  if (!pins.length) return []
  const y = T / 2 + 1.25
  const out = []
  // 按 group 分：每组如果写了 housing:false 就只留孔，不画塑壳（避免盖住脚孔）
  const groups = new Map()
  for (const h of pins) {
    const k = h.group ?? '__main'
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(h)
  }
  const specs = [hd, ...(hd.extra_groups ?? [])]
  for (const [k, arr] of groups) {
    const spec = specs.find((g, i) => (i === 0 ? '__main' : g.id ?? `g${i}`) === k)
    if (spec?.housing === false) continue
    const xs = arr.map((p) => p.x)
    const zs = arr.map((p) => p.z)
    const x0 = Math.min(...xs), x1 = Math.max(...xs)
    const z0 = Math.min(...zs), z1 = Math.max(...zs)
    out.push({
      shape: 'box',
      name: `header-housing-${k}`,
      at: [(x0 + x1) / 2, y, (z0 + z1) / 2],
      size: [Math.max(2.5, x1 - x0 + 2.5), 2.5, Math.max(2.5, z1 - z0 + 2.5)],
      color: [0.08, 0.08, 0.09],
      metallic: 0.15,
      roughness: 0.8,
    })
  }
  return out
}

/** 声明式几何 → 网格列表。YAML 里写 shape: box / cyl / pcb 就能出模型 */
function geometryToMeshes(geoIn, part) {
  let geo = Array.isArray(geoIn) ? geoIn : []
  let extra = []
  if (part?.category === 'sensor') {
    // 传感器：旧 header/hole-*/pad-* 块与新的 mechanical 真值可能打架，统一以 mechanical 为准重生成
    geo = geo.filter((g) => g.name !== 'header' && !/^hole/.test(g.name ?? '') && !/^pad-/.test(g.name ?? ''))
    extra = autoHeaderGeometry(part)
  }
  const out = [...geo, ...extra].map((g) => {
    const at = g.at ?? [0, 0, 0]
    const mesh =
      g.shape === 'pcb' && part?.mechanical?.outline
        ? pcbMesh(part.mechanical)
        : g.shape === 'cyl'
        ? cylMesh(at, g.r, g.h, g.axis ?? 'y', g.seg ?? 28)
        : boxMesh(at, g.size ?? [10, 10, 10])
    const mat = normMat(g.color ?? [0.5, 0.5, 0.5], g.metallic ?? 0.2, g.roughness ?? 0.6)
    return {
      ...mesh,
      name: g.name ?? g.shape,
      color: mat.color,
      metallic: mat.metallic,
      roughness: mat.roughness,
    }
  })

  // 铜环单独成节点：它属于板子，不随"排针开关"隐藏
  const holeNum =
    (part?.mechanical?.mount_holes ?? []).length +
    (part?.mechanical?.headers?.rows ?? 0) * (part?.mechanical?.headers?.count ?? 0)
  if (part?.mechanical?.outline && geo.some((g) => g.shape === 'pcb') && holeNum > 0) {
    out.push({
      ...padRingMesh(part.mechanical),
      name: 'pcb-pads',
      color: [0.62, 0.4, 0.11].map(srgbToLinear),
      metallic: 0.25,
      roughness: 0.55,
    })
  }

  // 排针：位置直接引用孔位，免得"孔在 A、针在 B"
  const hd = part?.mechanical?.headers
  if (hd?.render_pins && part.mechanical.outline) {
    const mech = mechToModel(part.mechanical)
    const top = mech.T / 2
    const h = hd.pin_height_mm ?? 8.5
    const pins = mech.holes
      .filter((x) => x.kind === 'pin')
      .map((x) => cylMesh([x.x, top + h / 2, x.z], 0.32, h, 'y', 10))
    if (pins.length) {
      out.push({
        ...mergeMeshes(pins),
        name: 'header-pins',
        color: [0.78, 0.66, 0.36].map(srgbToLinear),
        metallic: 0.9,
        roughness: 0.32,
      })
    }
  }
  return out
}


/* ---------------------------------------------------------------- *
 * 样板件 esp32-s3 的手工模型（保留原样，它比声明式细节多）
 * ---------------------------------------------------------------- */
function boardModel(part) {
  const L = part.dimensions.length
  const W = part.dimensions.width
  const T = 0.9
  const top = T / 2
  const b = []
  const add = (name, c, s, color, metallic = 0.1, roughness = 0.7) =>
    b.push({ name, c, s, color, metallic, roughness })

  add('pcb', [0, 0, 0], [L, T, W], [0.10, 0.115, 0.13], 0.05, 0.62)

  const pitch = 2.54
  const rows = 9
  for (let i = 0; i < rows; i++) {
    const x = (i - (rows - 1) / 2) * pitch
    for (const z of [W / 2 - 0.6, -(W / 2 - 0.6)]) {
      add('pad', [x, 0, z], [1.7, T + 0.12, 1.2], [0.80, 0.65, 0.32], 0.95, 0.30)
    }
  }

  add('usb-c', [L / 2 - 3.6, top + 1.30, 0], [7.4, 2.6, 9.0], [0.52, 0.55, 0.59], 1.0, 0.30)
  add('usb-mouth', [L / 2 - 0.15, top + 1.30, 0], [0.5, 1.4, 7.6], [0.06, 0.07, 0.08], 0.0, 0.9)
  add('chip', [-2.6, top + 0.40, -1.4], [5.0, 0.80, 5.0], [0.095, 0.10, 0.11], 0.15, 0.52)
  add('xtal', [2.6, top + 0.28, -5.4], [1.2, 0.56, 1.6], [0.66, 0.68, 0.70], 0.85, 0.35)

  for (const z of [4.0, -4.0]) {
    add('button', [4.8, top + 0.62, z], [3.3, 1.24, 3.3], [0.17, 0.175, 0.19], 0.2, 0.65)
  }

  add('led-rgb', [-7.0, top + 0.24, 6.0], [1.6, 0.48, 1.6], [0.84, 0.85, 0.88], 0.2, 0.4)
  add('led-pwr', [-7.0, top + 0.20, 3.6], [1.0, 0.40, 1.0], [0.72, 0.14, 0.14], 0.2, 0.45)

  for (let k = 0; k < 3; k++) {
    add('antenna', [-9.9, top + 0.03, -3.4 + k * 3.2], [1.3, 0.06, 2.4], [0.78, 0.62, 0.28], 0.9, 0.35)
  }

  add('back-part', [-1.0, -top - 0.22, 3.2], [7.5, 0.44, 4.0], [0.14, 0.15, 0.16], 0.2, 0.7)

  return b
}

function boxesToMeshes(boxes) {
  return boxes.map((b) => {
    const mat = normMat(b.color, b.metallic, b.roughness)
    return {
      ...boxMesh(b.c, b.s),
      name: b.name,
      color: mat.color,
      metallic: mat.metallic,
      roughness: mat.roughness,
    }
  })
}

/* ---------------------------------------------------------------- *
 * 主流程：遍历所有零件
 * ---------------------------------------------------------------- */
function walkParts(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkParts(full))
    else if (entry.name === 'part.yaml') out.push(dir)
  }
  return [...new Set(out)].sort()
}

let nSvg = 0
let nGlb = 0
let nMesh = 0
let nDxf = 0
let nVendor = 0

for (const dir of walkParts(PARTS)) {
  const part = yaml.load(fs.readFileSync(path.join(dir, 'part.yaml'), 'utf8'))
  const rel = path.relative(ROOT, dir)

  if (part.pinmap) {
    const pmFile = path.join(dir, part.pinmap)
    if (fs.existsSync(pmFile)) {
      const pm = JSON.parse(fs.readFileSync(pmFile, 'utf8'))
      const svg =
        part.mechanical?.headers
          ? svgPhysical(part, pm) ?? (pm.canvas ? svgPrecise(part, pm) : svgGeneric(part, pm))
          : pm.canvas
            ? svgPrecise(part, pm)
            : svgGeneric(part, pm)
      fs.writeFileSync(path.join(dir, 'board.svg'), svg, 'utf8')
      nSvg++
      console.log(`${rel}/board.svg  ${Buffer.byteLength(svg)} bytes  ·  ${pm.pins?.length ?? 0} pin`)
    }
  }

  const m = part.model ?? {}
  // 厂商 STEP 直读的模型：GLB 已经由 import-step.mjs 生成，这里不重建，
  // 免得被声明式几何盖掉 —— 那样等于把 CAD 精度又换回圆柱和盒子。
  if (m.glb && m.source === 'vendor_step' && fs.existsSync(path.join(dir, m.glb))) {
    nGlb++
    nVendor++
    console.log(`${rel}/${m.glb}  ${fs.statSync(path.join(dir, m.glb)).size} bytes  ·  厂商 STEP 直读，不重建`)
  } else if (m.glb && m.geometry) {
    const meshes = geometryToMeshes(m.geometry, part)
    const glb = buildGlb(meshes)
    fs.mkdirSync(path.join(dir, path.dirname(m.glb)), { recursive: true })
    fs.writeFileSync(path.join(dir, m.glb), glb)
    nGlb++
    nMesh += meshes.length
    console.log(`${rel}/${m.glb}  ${glb.length} bytes  ·  ${meshes.length} 个部件`)
  } else if (m.glb && part.id === 'mcu-esp32-s3-super-mini') {
    const boxes = boardModel(part)
    const glb = buildGlb(boxesToMeshes(boxes))
    fs.mkdirSync(path.join(dir, path.dirname(m.glb)), { recursive: true })
    fs.writeFileSync(path.join(dir, m.glb), glb)
    nGlb++
    nMesh += boxes.length
    console.log(`${rel}/${m.glb}  ${glb.length} bytes  ·  ${boxes.length} 个部件`)
  }

  // 有机械真值就顺手导一份 DXF：工装、激光切割、3D 打印机直接能吃
  if (part.mechanical?.outline) {
    const dxf = pcbDxf(part)
    fs.writeFileSync(path.join(dir, 'model', 'part.dxf'), dxf, 'utf8')
    nDxf++
    const { holes } = mechToModel(part.mechanical)
    console.log(`${rel}/model/part.dxf  ${Buffer.byteLength(dxf)} bytes  ·  ${holes.length} 个孔`)
  }
}

console.log(`\n${nSvg} 张引脚图 · ${nGlb} 个模型（其中 ${nVendor} 个来自厂商 STEP） · ${nMesh} 个部件 · ${nDxf} 份工装 DXF`)
