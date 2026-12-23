/**
 * Vite 開發伺服器外掛
 * 把 /api/* 掛到 Vite 自帶的 dev server 上，
 * 這樣 `npm run dev` 一條命令就能同時擁有熱更新和 JSON 檔案讀寫，不用另起連接埠或配代理。
 */

import { handleApi } from './api.js'
import { ensureData, clearActiveFlowCue } from './store.js'
import { relayView, shelveFinishedRelay } from './relay.js'
import { setServerBinding } from './remote.js'

export function lotteryApiPlugin() {
  return {
    name: 'lucky-night-api',
    configureServer(server) {
      ensureData()
      shelveFinishedRelay()
      clearActiveFlowCue(relayView().session?.stepId)
      server.httpServer?.once('listening', () => {
        const addr = server.httpServer?.address()
        if (addr && typeof addr === 'object') {
          setServerBinding({ host: server.config.server.host ? '0.0.0.0' : addr.address, port: addr.port })
        }
      })
      // 直接 use 會排在 Vite 內部中介軟體之前，/api 不會被 SPA fallback 吃掉
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next()
        handleApi(req, res).catch(next)
      })
    },
  }
}
