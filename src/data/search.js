/**
 * 搜索：三路匹配 + 打分。
 *
 *   原文命中  >  全拼命中  >  首字母命中
 * 同一零件多路命中取最高分，不做加权求和——避免"名字沾点边但其实是别的东西"排到前面。
 */
import index from './search-index.json'

const squash = (s) => String(s ?? '').toLowerCase().replace(/[\s\-_/·,，、()（）[\]【】]+/g, '')

/** 中文全角标点、空格都吃掉，输入 "esp32 s3" 和 "esp32s3" 等价 */
export const normalizeQuery = squash

function scoreOf(rec, q) {
  if (!q) return 0
  if (rec.text.includes(q)) {
    // 原文从头命中给 100，中间命中给 80
    return rec.text.startsWith(q) ? 100 : 80
  }
  if (rec.py.includes(q)) return rec.py.startsWith(q) ? 60 : 45
  if (rec.ini.includes(q)) return 30
  return 0
}

/**
 * @param {string} raw 用户输入
 * @param {{ cat?: string }} opts
 * @returns {Array} 命中的索引记录，按分数降序
 */
export function searchParts(raw, { cat } = {}) {
  const q = normalizeQuery(raw)
  const pool = cat ? index.filter((r) => r.cat === cat) : index
  if (!q) return pool

  return pool
    .map((r) => ({ rec: r, score: scoreOf(r, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.rec.name.localeCompare(b.rec.name, 'zh-CN'))
    .map((x) => x.rec)
}

export const allIndexed = index
