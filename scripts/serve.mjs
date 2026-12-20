#!/usr/bin/env node
/**
 * 极简静态文件服务（npm run serve）。
 *
 * 存在的理由：Vite 产物是 ES module，file:// 下浏览器会拒绝加载，
 * 必须有 http 服务。`vite preview` 也能干这事，但它依赖 devDependencies，
 * 而这里只需要 dist/ 加上 node 本身，给"只想点开看看"的场景用。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.join(PROJECT, 'dist')
const PORT = Number(process.env.PORT ?? 8765)
/** 核查台本地同步文件：页面打标签后 POST 到这里，豆包直接读这份 JSON */
const REVIEW_FILE = path.join(PROJECT, 'data', 'reviews', 'latest.json')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

if (!fs.existsSync(ROOT)) {
  console.error(`没有找到 dist/，先跑 npm run build`)
  process.exit(1)
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(obj))
}

/** 核查台同步接口：GET 读回 / POST 落盘（仅本机预览服务提供，GitHub Pages 上自动降级为浏览器本地保存） */
function handleReviewApi(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { Allow: 'GET, POST, OPTIONS' }).end()
    return true
  }
  if (req.method === 'GET') {
    try {
      sendJson(res, 200, JSON.parse(fs.readFileSync(REVIEW_FILE, 'utf8')))
    } catch {
      sendJson(res, 200, { version: 1, savedAt: null, items: {} })
    }
    return true
  }
  if (req.method === 'POST') {
    let raw = ''
    let tooBig = false
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 2 * 1024 * 1024) tooBig = true
    })
    req.on('end', () => {
      if (tooBig) {
        sendJson(res, 413, { ok: false, error: 'payload too large' })
        return
      }
      try {
        const body = JSON.parse(raw)
        if (!body || typeof body !== 'object' || typeof body.items !== 'object' || body.items === null || Array.isArray(body.items)) {
          sendJson(res, 400, { ok: false, error: 'invalid review payload' })
          return
        }
        const savedAt = new Date().toISOString()
        const out = {
          version: 1,
          savedAt,
          summary: typeof body.summary === 'string' ? body.summary.slice(0, 20000) : '',
          counts: body.counts ?? null,
          items: body.items,
        }
        fs.mkdirSync(path.dirname(REVIEW_FILE), { recursive: true })
        // 先写临时文件再原子改名，避免读到写到一半的 JSON
        const tmp = `${REVIEW_FILE}.${process.pid}.tmp`
        fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n', 'utf8')
        fs.renameSync(tmp, REVIEW_FILE)
        sendJson(res, 200, { ok: true, savedAt })
      } catch (e) {
        sendJson(res, 400, { ok: false, error: e.message })
      }
    })
    return true
  }
  sendJson(res, 405, { ok: false, error: 'method not allowed' })
  return true
}

http
  .createServer((req, res) => {
    let pathname = (req.url || '/').split('?')[0]
    if (pathname === '/__review' || pathname.startsWith('/__review/')) {
      handleReviewApi(req, res)
      return
    }
    let rel = decodeURIComponent(pathname)
    if (rel.endsWith('/')) rel += 'index.html'

    // 防目录穿越：解析后必须仍在 dist 内
    let file = path.join(ROOT, rel)
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end('forbidden')
      return
    }

    const sendFile = (f, status = 200) => {
      fs.readFile(f, (e, data) => {
        if (e) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404')
          return
        }
        res.writeHead(status, {
          'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream',
          'Cache-Control': 'no-cache',
        })
        res.end(data)
      })
    }

    // 预渲染后 /mcu/xxx/ 是目录：补 index.html；找不到就走 404.html 让客户端路由接管（和 GitHub Pages 一致）
    fs.stat(file, (err, st) => {
      if (!err && st.isDirectory()) file = path.join(file, 'index.html')
      fs.stat(file, (e2, st2) => {
        if (!e2 && st2.isFile()) {
          sendFile(file, 200)
        } else {
          const fb = path.join(ROOT, '404.html')
          if (fs.existsSync(fb)) sendFile(fb, 404)
          else res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404')
        }
      })
    })
  })
  .listen(PORT, () => {
    console.log(`零件库预览：http://127.0.0.1:${PORT}/`)
  })
