/**
 * Vite 開發伺服器外掛
 * 把 /api/* 掛到 Vite 自帶的 dev server 上，
 * 這樣 `npm run dev` 一條命令就能同時擁有熱更新和 JSON 檔案讀寫，不用另起連接埠或配代理。
 */

import { handleApi } from './api.js'
import { DATA_DIR, ensureData, clearActiveFlowCue } from './store.js'
import { relayView, shelveFinishedRelay } from './relay.js'
import { setServerBinding } from './remote.js'

/** Vite 預設不提供的檔案；自訂 server.fs.deny 會整個取代預設值，所以要一併列出 */
const VITE_DEFAULT_DENY = ['.env', '.env.*', '*.{crt,pem}', '**/.git/**']

/**
 * 資料目錄的拒絕規則。
 * Vite 會把專案根目錄當靜態檔提供，而 data/ 就在根目錄下：不擋的話，區域網路上的人不用配對碼
 * 就能直接下載名單與中獎記錄。規則比對的是正規化後的絕對路徑（不分大小寫），
 * 所以 /data/…、/@fs/…、?raw、?import 等各種取法都擋得到。
 * 路徑裡的萬用字元改成「任一字元」，不依賴跳脫字元的寫法。
 */
export function dataDirDenyGlobs(dir = DATA_DIR) {
  const base = dir.replaceAll('\\', '/').replace(/\/+$/, '').replace(/[*?[\]{}()!+@|]/g, '?')
  return [base, `${base}/**`]
}

export function lotteryApiPlugin() {
  return {
    name: 'lucky-night-api',
    config() {
      return { server: { fs: { deny: [...VITE_DEFAULT_DENY, ...dataDirDenyGlobs()] } } }
    },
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
