/** 数据字典与格式化工具 —— 页面上所有"人话翻译"集中在这里，组件不各写一份 */

export const FN_LABEL = {
  digital: '数字',
  analog: 'ADC',
  pwm: 'PWM',
  interrupt: '中断',
  power: '电源',
  ground: '地',
  'i2c-candidate': 'I2C',
  uart: 'UART',
  spi: 'SPI',
}

export const fnLabel = (f) => FN_LABEL[f] ?? f

export const fnClass = (f) =>
  f === 'power' || f === 'ground' ? 'pwr' : f === 'i2c-candidate' ? 'hot' : ''

export const SRC_LABEL = {
  official: '官方',
  measured: '实测',
  community: '社区',
  estimated: '推算',
}

export const srcLabel = (s) => SRC_LABEL[s] ?? s

export const VIEW_LABEL = { front: '正面', back: '背面', side: '侧面', detail: '细节' }

export const viewLabel = (v) => VIEW_LABEL[v] ?? v ?? ''

/** 规格值的显示：数字带单位，字符串原样 */
export const fmtSpec = (s) =>
  typeof s.value === 'number' ? `${s.value}${s.unit ? ' ' + s.unit : ''}` : s.value

/**
 * 引脚的系统提示。
 * 这些坑不写在数据里，因为它们是"芯片事实"而不是"这块板的事实"，
 * 换一块 S3 的板子同样适用。
 */
export function pinHint(p) {
  if (p.functions?.includes('power') || p.functions?.includes('ground')) {
    return '电源脚，不受 GPIO 逻辑影响'
  }
  if (p.functions?.includes('strapping')) return 'strapping 脚，上电状态可能影响启动模式'
  return ''
}

export function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/** 机械安装的一句话描述，header 和库存面板共用 */
export function mountText(part) {
  const m = part.interfaces?.mechanical ?? {}
  if (m.mount === 'header') {
    const pitch = m.header_pitch ? `${m.header_pitch}mm 排针` : '排针'
    return `${pitch}，${m.mount_hole_dia ? '带安装孔' : '无安装孔'}`
  }
  if (m.mount === 'screw') return `螺丝固定${m.mount_hole_dia ? `，孔 ${m.mount_hole_dia}mm` : ''}`
  if (m.mount === 'none') return '无固定位'
  return m.note?.trim() || '—'
}

/**
 * 日期格式化。
 * YAML 里写 2026-12-15 会被 js-yaml 解析成 Date，
 * 直接渲染就是 2026-12-15T00:00:00.000Z，页面上很难看。
 */
export function fmtDate(v) {
  if (!v) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  const s = String(v)
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : s
}

/**
 * 接口类型的中文写法。
 * 数据里的 connector 大多是已经写好的中文（"2×15 排针（2.54）"），
 * 只有 USB 那几个是英文码，这里只翻译码，别的一律原样返回，
 * 免得把写好的中文再"翻译"坏。
 */
const CONNECTOR_LABEL = {
  'usb-c': 'USB-C',
  'micro-usb': 'Micro USB',
  'usb-micro': 'Micro USB',
  'mini-usb': 'Mini USB',
  'usb-mini': 'Mini USB',
  terminal: '接线端子',
  jst: 'JST 插头',
  header: '排针',
  screw: '螺丝端子',
  wire: '焊线/引线',
  none: '无接口',
}

export const connectorLabel = (c) => {
  if (c == null || c === '') return ''
  return CONNECTOR_LABEL[String(c).toLowerCase()] ?? String(c)
}

/** 电流分项的写法：idle/peak 之外还有各板子自己的 key */
const CURRENT_LABEL = {
  idle: '待机',
  peak: '峰值',
  typical: '典型',
  wifi_tx_peak: 'WiFi 发送峰值',
  wifi_rx: 'WiFi 接收',
  tx_peak: '发送峰值',
  motor_stall: '堵转',
}

export const currentLabel = (k) => CURRENT_LABEL[k] ?? k
