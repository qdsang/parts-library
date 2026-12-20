#!/usr/bin/env node
/**
 * 生成搜索索引（src/data/search-index.json）。
 *
 * 为什么不在浏览器里算拼音：pinyin-pro 打进去要一百多 KB，
 * 而索引是构建期就能定死的，没必要让每个访客都下载一遍字典。
 *
 * 每个零件生成三条可匹配串：
 *   text  原文（名称/别名/标签/丝印风格的连写）
 *   py    全拼，去空格与分隔符
 *   ini   每字首字母，用来支持 "mbb" → 迷你板
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { pinyin } from 'pinyin-pro'
import { catLabel, catOrder } from '../src/data/categories.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PARTS = path.join(ROOT, 'parts')
const OUT = path.join(ROOT, 'src/data/search-index.json')

const squash = (s) => String(s ?? '').toLowerCase().replace(/[\s\-_/·,，、()（）[\]【】]+/g, '')

/** 汉字转全拼 / 首字母；非汉字原样保留 */
const toPy = (s) => squash(pinyin(String(s ?? ''), { toneType: 'none', type: 'array' }).join(''))
const toIni = (s) =>
  squash(
    pinyin(String(s ?? ''), { toneType: 'none', type: 'array', pattern: 'first' }).join('')
  )

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (e.name === 'part.yaml') acc.push(full)
  }
  return acc
}

const records = []

for (const file of walk(PARTS)) {
  let part
  try {
    part = yaml.load(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    console.warn(`跳过 ${file}：${err.message}`)
    continue
  }
  if (!part || typeof part !== 'object') continue

  const dir = path.relative(PARTS, path.dirname(file)).split(path.sep).join('/')
  const cat = part.category ?? dir.split('/')[0]
  const sub = part.subcategory ?? ''

  // 索引里只放卡片要显示的东西，不塞整份数据
  const partDir = path.dirname(file)
  let pinCount = 0
  const pinFile = path.join(partDir, 'pinmap.json')
  if (fs.existsSync(pinFile)) {
    try {
      pinCount = JSON.parse(fs.readFileSync(pinFile, 'utf8')).pins?.length ?? 0
    } catch {
      pinCount = 0
    }
  }
  const glb = part.model?.glb ? path.join(partDir, part.model.glb) : null
  const has3d = Boolean(glb && fs.existsSync(glb) && part.model?.status !== 'none')

  // 参与搜索的原文片段，权重从高到低
  const fields = [
    part.name,
    part.id,
    ...(part.aliases ?? []),
    ...(part.tags ?? []),
    catLabel(cat),
    sub,
  ].filter(Boolean)

  records.push({
    id: part.id,
    path: `/${dir}/`,
    name: part.name,
    cat,
    catLabel: catLabel(cat),
    sub,
    status: part.status ?? '',
    tags: part.tags ?? [],
    aliases: part.aliases ?? [],
    pins: pinCount,
    has3d,
    // 机械精度：''=示意拼装，approximate=板框近似，cad=厂商 3D 图纸，surveyed=机械图真值
    grade: part.mechanical?.grade ?? '',
    // 孔位：排针孔 + 安装孔。3D 里能挖出孔来，才谈得上照着画壳、做夹具
    holes:
      (part.mechanical?.headers?.rows ?? 0) * (part.mechanical?.headers?.count ?? 0) +
      (part.mechanical?.mount_holes ?? []).length,
    photos: (part.photos ?? []).length,
    text: squash(fields.join(' ')),
    py: toPy(fields.join(' ')),
    ini: toIni(fields.join(' ')),
  })
}

records.sort((a, b) => catOrder(a.cat) - catOrder(b.cat) || a.name.localeCompare(b.name))

fs.writeFileSync(OUT, JSON.stringify(records, null, 2) + '\n', 'utf8')
console.log(`search-index.json  ${records.length} 条`)
