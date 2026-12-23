/**
 * 生產模式服務
 * 一條命令同時提供：JSON 檔案讀寫 API + 打包後的靜態頁面。
 *   npm run build && npm run serve   →  http://localhost:5273
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleApi } from './api.js'
import { parseRequestUrl, sendBufferWithRange } from './http.js'
import { ensureData, clearActiveFlowCue, DATA_DIR } from './store.js'
import { buildRemoteInfo, setServerBinding } from './remote.js'
import { relayView, shelveFinishedRelay } from './relay.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')
const DEFAULT_PORT = Number(process.env.PORT) || 5273

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

function serveStatic(req, res) {
  let rel
  try {
    rel = decodeURIComponent(parseRequestUrl(req).pathname)
  } catch {
    // 例如 `/%`：回 400 即可，不能讓例外中斷整個服務
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('無效的請求網址')
    return
  }
  if (rel === '/') rel = '/index.html'

  const full = path.join(DIST, rel)
  // 防止 ../ 逃出 dist
  if (!full.startsWith(DIST + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    // SPA 備援：任何未命中的路徑都回到 index.html
    const fallback = path.join(DIST, 'index.html')
    if (!fs.existsSync(fallback)) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('尚未建置前端，請先執行 npm run build')
      return
    }
    const html = fs.readFileSync(fallback)
    res.writeHead(200, {
      'Content-Type': MIME['.html'],
      'Content-Length': html.length,
      // 入口 HTML 必須不快取：它一旦被快取住，頁面會一直引用舊的 bundle，
      // 表現為「改了程式碼但沒生效」。
      'Cache-Control': 'no-cache',
    })
    res.end(html)
    return
  }

  const ext = path.extname(full).toLowerCase()
  const isHashed = /-[A-Za-z0-9_]{8,}\.(js|css)$/.test(full)
  const data = fs.readFileSync(full)
  const cache = isHashed || ext === '.webm' || ext === '.mp4'
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  sendBufferWithRange(req, res, data, MIME[ext] || 'application/octet-stream', cache)
}

/** 瀏覽器會拒絕連線的連接埠（ERR_UNSAFE_PORT）；系統隨機分配時可能剛好抽到 */
const UNSAFE_PORTS = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

export function startServer({ port = DEFAULT_PORT, host } = {}) {
  ensureData()
  shelveFinishedRelay()
  clearActiveFlowCue(relayView().session?.stepId)

  const server = http.createServer((req, res) => {
    void (async () => {
      const handled = await handleApi(req, res)
      if (!handled) serveStatic(req, res)
    })().catch((error) => {
      // 最後防線：單一請求出錯只中斷該連線，現場服務要繼續運作
      console.error('請求處理失敗：', error)
      res.destroy()
    })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    const onListening = () => {
      const address = server.address()
      if (port === 0 && UNSAFE_PORTS.has(address?.port)) {
        server.close(() => server.listen(port, host, onListening))
        return
      }
      server.off('error', reject)
      const actualPort = typeof address === 'object' && address ? address.port : port
      const actualHost = typeof address === 'object' && address ? address.address : (host || '0.0.0.0')
      setServerBinding({ host: host || actualHost, port: actualPort })
      resolve({ server, port: actualPort, host: host || actualHost })
    }
    server.listen(port, host, onListening)
  })
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entryFile === fileURLToPath(import.meta.url)) {
  startServer({ port: DEFAULT_PORT }).then(({ port }) => {
    const remote = buildRemoteInfo({ socket: { localPort: port } })
    console.log('')
    console.log('  ✦ 星耀之夜 · 年會抽獎系統')
    console.log(`  抽獎大螢幕   http://localhost:${port}/#/stage`)
    console.log(`  管理後台   http://localhost:${port}/#/admin`)
    if (remote.primaryUrl) console.log(`  手機遙控   ${remote.primaryUrl}`)
    console.log(`  配對碼     ${remote.token}`)
    console.log(`  資料目錄   ${DATA_DIR}`)
    console.log('')
  }).catch((error) => {
    console.error('啟動失敗：', error)
    process.exitCode = 1
  })
}
