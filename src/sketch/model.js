/**
 * 草图/连线规划的纯计算部分。
 *
 * 这里不碰 DOM，也不存状态：给零件算卡片尺寸、算引脚落点、
 * 算贝塞尔控制点、判冲突。画布组件只负责把这些数字画出来。
 *
 * 引脚落点依据 pinmap.json 的 layout.type（和引脚图是同一套规则）：
 *   single      沿卡片下沿一排
 *   dual        a 组贴左边、b 组贴右边
 *   horizontal  a 组贴上边、b 组贴下边
 * 落点在卡片边框上，圆点朝外画，连线端点就在圆点中心。
 */

export const PIN_R = 5
export const CARD_LONG = 168

/** 功能 → 颜色。电源红、地深灰、信号按类别分色，和详情页的标签体系一致 */
export const PIN_COLORS = {
  power: '#e04a3c',
  ground: '#565b63',
  digital: '#2f6fd0',
  analog: '#7a4fbf',
  pwm: '#b8791a',
  interrupt: '#2f8f7a',
  'i2c-candidate': '#c0392b',
  uart: '#2f6fd0',
  spi: '#2f6fd0',
}

export function pinColor(pin) {
  const fs = pin?.functions ?? []
  for (const f of fs) if (PIN_COLORS[f]) return PIN_COLORS[f]
  return '#6b7078'
}

/**
 * 统一引脚分组：pinmap 里既有 a/b（通用格式），也有 left/right（带 canvas 坐标的精确格式，
 * 比如 ESP32-S3 Super Mini）。草图布局只认 a=左/上、b=右/下，这里做一次归一。
 */
export const sideKey = (p) => (p?.side === 'b' || p?.side === 'right' ? 'b' : 'a')

/** a / b 两组引脚。dual 允许只有一组（比如单路继电器只在一侧竖排 3 针） */
export function pinGroups(part) {
  const pins = part?.pinmap?.pins ?? []
  return {
    a: pins.filter((p) => sideKey(p) === 'a'),
    b: pins.filter((p) => sideKey(p) === 'b'),
  }
}

/** 通用板图格式里，上下两排用 layout.horizontal=true；兼容旧的 type='horizontal' */
function wantsHorizontal(part) {
  const l = part?.pinmap?.layout
  return l?.horizontal === true || l?.type === 'horizontal'
}

/** layout 缺省时按引脚分布推断：两侧都有就是 dual，否则 single */
export function layoutType(part) {
  if (wantsHorizontal(part)) return 'horizontal'
  const explicit = part?.pinmap?.layout?.type
  if (explicit === 'single' || explicit === 'dual') return explicit
  const { a, b } = pinGroups(part)
  return a.length && b.length ? 'dual' : 'single'
}

/** 最长边固定 168，短边按物理比例，太薄的给 52 下限。这是未按引脚数撑开的基础尺寸 */
export function baseCardSize(part) {
  const L = Number(part?.dimensions?.length) || 30
  const W = Number(part?.dimensions?.width) || 20
  const long = Math.max(L, W)
  const ratio = Math.min(L, W) / long
  const shortPx = Math.max(52, Math.round(CARD_LONG * ratio))
  return L >= W ? { w: CARD_LONG, h: shortPx } : { w: shortPx, h: CARD_LONG }
}

const PIN_STEP = 14

function orientType(part, orient) {
  const type = layoutType(part)
  if (orient === 'horizontal' && type === 'dual') return 'horizontal'
  if (orient === 'vertical' && type === 'horizontal') return 'dual'
  return type
}

/**
 * 把卡片按比例放大到引脚排得下。
 * 只拉伸一个方向会把实拍图和板图拉变形，所以这里等比放大整张卡。
 */
export function fitCardSize(part, w, h, orient) {
  const pins = part?.pinmap?.pins ?? []
  if (!pins.length) return { w: Math.round(w), h: Math.round(h) }
  const type = orientType(part, orient)
  const { a, b } = pinGroups(part)
  const rows = Math.max(a.length, b.length)
  if (type === 'dual') {
    const need = rows > 1 ? (rows - 1) * PIN_STEP + 24 : 0
    if (need > h) {
      const k = need / h
      w *= k
      h = need
    }
  } else if (type === 'horizontal') {
    const need = rows > 1 ? (rows - 1) * PIN_STEP + 24 : 0
    if (need > w) {
      const k = need / w
      w = need
      h *= k
    }
  } else {
    // 单排脚：宽度至少要排得开，否则引脚名挤在一起
    w = Math.max(w, pins.length * 18 + 24)
  }
  return { w: Math.round(w), h: Math.round(h) }
}

/** 卡片尺寸：未指定朝向时按 pinmap 自身布局；实拍/引脚图模式由调用方传入朝向 */
export function cardSize(part, orient) {
  const base = baseCardSize(part)
  return fitCardSize(part, base.w, base.h, orient)
}

/**
 * 引脚在卡片内的落点（相对卡片左上角）。
 * orient='horizontal' 可把双列布局临时转成上下两排（实拍图横放时用）；
 * orient='vertical' 可把上下布局转回左右两列。
 * 返回的 nx/ny 是朝外的单位法线，用来画短脚和定控制点方向。
 */
export function pinLayout(part, w, h, orient) {
  const pins = part?.pinmap?.pins ?? []
  if (!pins.length) return []
  const type = orientType(part, orient)
  const { a: groupA, b: groupB } = pinGroups(part)
  const out = []
  const push = (pin, x, y, nx, ny) => out.push({ pin, x, y, nx, ny })

  if (type === 'dual' && (groupA.length || groupB.length)) {
    const usable = Math.max(20, h - 24)
    const colY = (i, n) => (n <= 1 ? 12 + usable / 2 : 12 + (usable / (n - 1)) * i)
    groupA.forEach((p, i) => push(p, 0, colY(i, groupA.length), -1, 0))
    groupB.forEach((p, i) => push(p, w, colY(i, groupB.length), 1, 0))
  } else if (type === 'horizontal' && (groupA.length || groupB.length)) {
    const usable = Math.max(20, w - 24)
    const rowX = (i, n) => (n <= 1 ? 12 + usable / 2 : 12 + (usable / (n - 1)) * i)
    groupA.forEach((p, i) => push(p, rowX(i, groupA.length), 0, 0, -1))
    groupB.forEach((p, i) => push(p, rowX(i, groupB.length), h, 0, 1))
  } else {
    // 单排：下沿居中，间距上限 44，太开又像散架
    const n = pins.length
    const gap = n > 1 ? Math.min(44, Math.max(14, (w - 28) / (n - 1))) : 0
    const start = w / 2 - ((n - 1) * gap) / 2
    pins.forEach((p, i) => push(p, start + i * gap, h, 0, 1))
  }
  return out
}

/** 实例上某个引脚的世界坐标 */
export function pinWorld(inst, part, pinIndex) {
  const { w, h } = cardSize(part)
  const p = pinLayout(part, w, h)[pinIndex]
  if (!p) return null
  return { x: inst.x + p.x, y: inst.y + p.y, nx: p.nx, ny: p.ny }
}

/** 三次贝塞尔在 t 处的点，给控制柄定位用 */
export function bezierAt(p0, c1, c2, p1, t) {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * c1.x + c * c2.x + d * p1.x,
    y: a * p0.y + b * c1.y + c * c2.y + d * p1.y,
  }
}

/** 端点法线方向的默认控制柄：线从引脚垂直伸出去，像真实走线 */
export function defaultHandles(a, b, dist = 56) {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const d = Math.max(36, Math.min(dist, len * 0.45))
  return {
    c1: { x: a.x + a.nx * d, y: a.y + a.ny * d },
    c2: { x: b.x + b.nx * d, y: b.y + b.ny * d },
  }
}

const VOLT_RE = /(\d+(?:[.,]\d+)?)\s*V/i
// 「3.3–5V」「2.7–10.8V」这种是范围，取哪一头都会判错
const RANGE_RE = /\d(?:[.,]\d+)?\s*[–—\-~〜至]\s*\d/
// 「3.3V/5V」「3.3/5V」都是跳线二选一，同样不是一个确定值
const MULTI_RE = /\d(?:[.,]\d+)?\s*V?\s*\/\s*\d/i

/**
 * 从引脚丝印/副行里抠电压，抠不到返回 null（宁可不判，也不瞎猜）。
 * 「3V3」这种写法要先归一成 3.3，否则 3V3 和 3.3V 会被判成两个电压。
 * 范围和多选一都返回 null —— 这类脚本来就不该参与"电压不一致"的判定，
 * 否则 MPU6050 的 VCC（3.3–5V）会被抠成 5，接 3V3 就误报红。
 */
export function pinVolt(pin) {
  const s = `${pin?.sub ?? ''} ${pin?.silkscreen ?? ''}`
  if (RANGE_RE.test(s) || MULTI_RE.test(s)) return null
  if (/3V3|3\.3V/i.test(s)) return 3.3
  const m = s.match(VOLT_RE)
  return m ? Number(m[1].replace(',', '.')) : null
}

/**
 * 冲突判断，只认明确的两类：
 *   1. 电源直接连到地（烧）
 *   2. 两个电源脚电压不同（3.3 接 5 / 12）
 * 其它组合一律不报 —— 报错的依据不足时，静默比误报好。
 */
export function detectConflicts(wires, resolve) {
  const out = []
  for (const w of wires) {
    const a = resolve(w.from)
    const b = resolve(w.to)
    if (!a || !b) continue
    const fa = new Set(a.pin.functions ?? [])
    const fb = new Set(b.pin.functions ?? [])
    const pwrA = fa.has('power')
    const pwrB = fb.has('power')
    const gndA = fa.has('ground')
    const gndB = fb.has('ground')

    if ((pwrA && gndB) || (gndA && pwrB))
      out.push({ wire: w.id, level: 'error', text: `${a.pin.silkscreen ?? a.pin.id} 与 ${b.pin.silkscreen ?? b.pin.id} 是电源对地，直连会短烧` })
    else if (pwrA && pwrB) {
      const va = pinVolt(a.pin)
      const vb = pinVolt(b.pin)
      if (va != null && vb != null && va !== vb)
        out.push({ wire: w.id, level: 'error', text: `${a.pin.silkscreen ?? a.pin.id}（${va}V）与 ${b.pin.silkscreen ?? b.pin.id}（${vb}V）电压不一致` })
    }
  }
  return out
}

/** 导出的 SVG 需要一个能看的外框，按所有卡片算包围盒 */
export function bounds(instances, parts) {
  if (!instances.length) return { x: 0, y: 0, w: 800, h: 500 }
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const it of instances) {
    const part = parts[it.dir]
    if (!part) continue
    const { w, h } = cardSize(part)
    x1 = Math.min(x1, it.x)
    y1 = Math.min(y1, it.y)
    x2 = Math.max(x2, it.x + w)
    y2 = Math.max(y2, it.y + h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}
