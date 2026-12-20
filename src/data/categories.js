/** 分类字典：parts/ 下的目录名 → 中文名。首页分组、筛选 chip、面包屑、搜索都用这一份。 */

export const CATEGORIES = [
  { key: 'mcu', label: '主控与开发板' },
  { key: 'sensor', label: '传感器' },
  { key: 'driver', label: '电机驱动' },
  { key: 'motor', label: '电机与执行器' },
  { key: 'power', label: '电源与充电' },
  { key: 'comm', label: '通信模块' },
  { key: 'memory', label: '存储' },
  { key: 'hmi', label: '人机交互' },
  { key: 'connector', label: '连接与线材' },
  { key: 'mechanical', label: '机械结构' },
]

const MAP = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]))

export const catLabel = (key) => MAP[key] ?? key ?? '未分类'

export const catOrder = (key) => {
  const i = CATEGORIES.findIndex((c) => c.key === key)
  return i === -1 ? 99 : i
}
