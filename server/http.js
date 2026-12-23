/**
 * 伺服器端通用 HTTP 工具：JSON 響應、請求體限長讀取、網址解析與前端建置版本探測。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')

/**
 * 目前 dist 裡發布的是哪個 bundle（如 `index-DfhuQL-O.js`）。
 *
 * 前端拿它做「版本哨兵」：SPA 開啟後不會自己重新載入，分頁可能一直跑著
 * 幾十分鐘前建置的舊 JS，表現成「功能沒生效 / 點了沒反應」。
 * 頁面定期對比這個值，發現自己跑的 bundle 已過時就提示重新整理。
 * 開發模式（dist 不存在）返回空串，前端不提示。
 */
export function currentBuild() {
  try {
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
    const m = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('請求體過大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** 解析請求網址；格式錯誤（例如 `//`）時返回 null，由呼叫端回 400，不能讓例外中斷服務 */
export function parseRequestUrl(req) {
  try {
    return new URL(req.url || '/', 'http://localhost')
  } catch {
    return null
  }
}

/** 支援 HTTP Range（206 Partial Content），確保 MP4/WebM 影片可無縫 seek 與循環播放 */
export function sendBufferWithRange(req, res, data, contentType, cacheControl) {
  const total = data.length
  const rangeHeader = typeof req.headers?.range === 'string' ? req.headers.range : ''
  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/)
  if (match && total > 0) {
    let start = match[1] ? Number(match[1]) : 0
    let end = match[2] ? Number(match[2]) : total - 1
    if (!match[1] && match[2]) {
      const suffix = Number(match[2])
      start = Math.max(0, total - suffix)
      end = total - 1
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` })
      res.end()
      return
    }
    end = Math.min(end, total - 1)
    const chunk = data.subarray(start, end + 1)
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Length': chunk.length,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    })
    res.end(chunk)
    return
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': total,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
  })
  res.end(data)
}
