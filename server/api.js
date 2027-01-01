/**
 * API 路由分發層
 * 同時被 Vite 開發伺服器中介軟體（server/vite-plugin.js）
 * 和獨立 Node 服務（server/index.js）沿用，保證開發與生產行為一致。
 */

import { DATA_DIR, ensureData, readAll, readMeta, writeSections, saveAsset, readAsset, assetExists, deleteAssetFile, mimeOf } from './store.js'
import { currentBuild, parseRequestUrl, readBody, sendBufferWithRange, sendJson } from './http.js'
import { attachEventStream, broadcastEvent, broadcastRaw, onlineDeviceIds, revokeRemoteEventClients } from './sse.js'
import {
  handleDisplayTarget,
  handlePresentationControl,
  handlePresentationUpload,
  setPresentationFocusHandler,
  stopPresentations,
} from './presentation.js'
import {
  authorizeRemoteRequest,
  buildRemoteInfo,
  ensureDevice,
  getRemoteState,
  isLoopbackRequest,
  isTrustedRequestSource,
  listDevices,
  LOCKED_MESSAGE,
  pairDevice,
  rotateRemoteToken,
  setLockedDevice,
  setRemoteEnabled,
  verifyToken,
} from './remote.js'
import { RelayError, relayAction, relayRefresh, relayView, relayViewFresh, resetRelay } from './relay.js'
import { scopeRemotePatch } from './remote-scope.js'
import { VoidError, voidRecords } from './void.js'
import { handleReportApi, setPdfRenderer } from './report-api.js'
import { handleQuickImportApi } from './quick-import-api.js'
import {
  handleUpdaterApi,
  notifyUpdaterState,
  setUpdaterController,
} from './updater.js'

export { notifyUpdaterState, setPdfRenderer, setPresentationFocusHandler, setUpdaterController, stopPresentations }

const JSON_LIMIT = 32 * 1024 * 1024
/** 遙控裝置只會送流程位置與一輪得主，用不到整份名單的容量 */
const REMOTE_JSON_LIMIT = 8 * 1024 * 1024
const ASSET_LIMIT = 200 * 1024 * 1024
const LIVE_MSG_LIMIT = 512 * 1024
/**
 * 遙控裝置報來的狀態，時鐘最多可以比這台電腦的時間快多少。
 * 各裝置收到狀態都會把自己的時鐘往上對齊；照收一個接近上限的值，之後每台發出的狀態都會超過上限、
 * 被其他裝置當成壞訊息丟掉，全場的即時同步就此失效（見 src/store/live.ts 的 MAX_CLOCK）。
 * 留十年是為了容許電腦的日期不準（例如主機板電池沒電），手機的時間則是對的。
 */
const REMOTE_CLOCK_AHEAD_MS = 10 * 365 * 24 * 3600 * 1000

/** 遙控裝置送來的狀態是否可以轉發；只檢查時鐘，其餘內容由各裝置自行檢查 */
function isRelayableRemotePhase(msg) {
  const clock = msg.snapshot?.clock
  return Number.isSafeInteger(clock) && clock >= 0 && clock <= Date.now() + REMOTE_CLOCK_AHEAD_MS
}
/** 裝置清單只給電腦本機看，手機拿不到其他手機的資訊 */
function remoteInfoFor(req, auth) {
  const info = buildRemoteInfo(req)
  return auth.local ? { ...info, devices: listDevices(onlineDeviceIds()) } : info
}

const REMOTE_RELAY_ACTIONS = new Set(['press', 'skip', 'end', 'enter', 'pause'])
/** 這些資料改了之後，接力場次還有多少人、多少獎品要重算 */
const RELAY_INPUTS = ['people', 'prizes', 'records', 'appendRecords']
const LIVE_TYPES = new Set(['hello', 'bye', 'syncRequest', 'phase', 'stopRequest', 'cmd', 'dataInvalidate'])

/** 檔案的上傳、刪除與簡報匯入只限執行本程式的電腦；回傳 true 代表已回絕 */
function refuseRemoteFileChange(res, auth) {
  if (auth.local) return false
  sendJson(res, 403, { error: '僅本機電腦可以上傳、刪除檔案或匯入簡報' })
  return true
}

/**
 * 處理 /api/* 請求。
 * @returns {Promise<boolean>} 是否已處理（false 表示交給後續中介軟體）
 */
export async function handleApi(req, res) {
  const url = parseRequestUrl(req)
  if (!url) {
    sendJson(res, 400, { error: '無效的請求網址' })
    return true
  }
  const pathname = url.pathname
  if (!pathname.startsWith('/api/')) return false

  if (!isTrustedRequestSource(req)) {
    sendJson(res, 403, { error: '已拒絕來自其他網站的請求' })
    return true
  }

  try {
    const auth = authorizeRemoteRequest(req, url)

    /* ---------------- 健康檢查 ---------------- */
    if (pathname === '/api/health' && req.method === 'GET') {
      ensureData()
      const remote = getRemoteState()
      const device = auth.ok && !auth.local ? ensureDevice(req, res) : null
      sendJson(res, 200, {
        ok: true,
        storage: 'json',
        dataDir: auth.ok ? DATA_DIR : undefined,
        build: currentBuild(),
        isLocal: auth.local,
        authorized: auth.ok,
        remoteEnabled: remote.enabled,
        locked: Boolean(auth.locked),
        deviceId: device?.id,
      })
      return true
    }

    /* ---------------- 手機配對驗證 ---------------- */
    if (pathname === '/api/remote/auth' && req.method === 'POST') {
      if (isLoopbackRequest(req)) {
        sendJson(res, 200, { ok: true, authorized: true, isLocal: true })
        return true
      }
      const remote = getRemoteState()
      if (!remote.enabled) {
        sendJson(res, 403, { error: '電腦端已暫停手機遙控，請在管理後台重新開啟' })
        return true
      }
      const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
      const candidate = String(input.token || '')
      if (!verifyToken(candidate)) {
        sendJson(res, 401, { error: '配對碼錯誤，請核對電腦管理端顯示的配對碼' })
        return true
      }
      if (!pairDevice(req, res, candidate)) {
        sendJson(res, 423, { error: LOCKED_MESSAGE })
        return true
      }
      sendJson(res, 200, { ok: true, authorized: true, isLocal: false })
      return true
    }

    /* ---------------- 中獎名單下載 ---------------- */
    // 排在遙控的鑑權門檻之前：掃碼下載名單的手機沒有、也不需要配對碼，改看名單自己的分享碼
    if (pathname.startsWith('/api/report/')) return await handleReportApi(req, res, url, pathname)

    /* ---------------- 區域網路遙控鑑權門檻 ---------------- */
    if (!auth.ok) {
      sendJson(res, auth.status || 401, { error: auth.error || '未授權的遠端存取' })
      return true
    }

    /* ---------------- 手機遙控連線資訊與開關 ---------------- */
    if (pathname === '/api/remote/info' && req.method === 'GET') {
      sendJson(res, 200, remoteInfoFor(req, auth))
      return true
    }

    if (pathname === '/api/remote/config' && req.method === 'POST') {
      if (!auth.local) {
        sendJson(res, 403, { error: '僅本機電腦可以修改遙控開關、配對碼或手機鎖定' })
        return true
      }
      const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
      if (typeof input.enabled === 'boolean') {
        setRemoteEnabled(input.enabled)
        if (!input.enabled) revokeRemoteEventClients('disabled')
      }
      if (input.resetToken) {
        rotateRemoteToken()
        revokeRemoteEventClients('token-rotated')
      }
      if (input.lockDevice === null || typeof input.lockDevice === 'string') {
        if (!setLockedDevice(input.lockDevice)) {
          sendJson(res, 404, { error: '找不到這支手機，請確認它已重新連線' })
          return true
        }
        if (input.lockDevice !== null) revokeRemoteEventClients('locked', input.lockDevice)
      }
      sendJson(res, 200, remoteInfoFor(req, auth))
      return true
    }

    /* ---------------- 自動更新 ---------------- */
    if (pathname.startsWith('/api/updater/')) {
      if (await handleUpdaterApi(req, res, pathname, auth)) return true
    }

    /* ---------------- 跨裝置即時抽獎/控制訊息轉發 ---------------- */
    if (pathname === '/api/live' && req.method === 'POST') {
      const raw = await readBody(req, LIVE_MSG_LIMIT)
      const msg = JSON.parse(raw.toString('utf8') || '{}')
      if (!msg || typeof msg !== 'object' || !LIVE_TYPES.has(msg.t) || typeof msg.from !== 'string' || !msg.from) {
        sendJson(res, 400, { error: '無效的即時控制訊息' })
        return true
      }
      if (!auth.local && msg.t === 'phase' && !isRelayableRemotePhase(msg)) {
        sendJson(res, 400, { error: '即時控制訊息的時間不正確，請確認這台裝置的日期與時間' })
        return true
      }
      // _host：這則訊息是不是這台電腦上的視窗發的。只有它們能開獎，所以由伺服器標記，不採用對方自己填的
      broadcastRaw('live', { ...msg, _host: auth.local })
      sendJson(res, 200, { ok: true })
      return true
    }

    /* ---------------- 跨裝置會話事件 ---------------- */
    if (pathname === '/api/events' && req.method === 'GET') {
      attachEventStream(res, { local: auth.local, deviceId: auth.device?.id })
      return true
    }

    /* ---------------- 全量讀取 / 增量寫入 ---------------- */
    if (pathname === '/api/state') {
      if (req.method === 'GET') {
        // 各裝置每隔幾秒輪詢一次：沒有變更時只回版本號，不重送整份名單
        const { rev } = readMeta()
        if (url.searchParams.get('since') === String(rev)) {
          sendJson(res, 200, { rev, unchanged: true })
          return true
        }
        // 作廢清單記著誰沒到、誰放棄，遙控用不到：只給這台電腦
        const { voided, ...shared } = readAll()
        sendJson(res, 200, auth.local ? { ...shared, voided } : shared)
        return true
      }
      if (req.method === 'PATCH' || req.method === 'PUT') {
        const raw = await readBody(req, auth.local ? JSON_LIMIT : REMOTE_JSON_LIMIT)
        const input = JSON.parse(raw.toString('utf8') || '{}')
        // 遙控裝置只能寫入遙控需要的部分（見 remote-scope.js）；電腦本機不受限制
        const before = readAll()
        const scoped = auth.local ? null : scopeRemotePatch(input, before)
        const patch = scoped ? scoped.patch : input
        const emptied = (key) => Array.isArray(patch[key]) && patch[key].length === 0
        // 清空記錄：中獎記錄清掉了，或是先全部作廢、再把作廢清單一起清掉
        const recordsCleared = emptied('records') && (before.records.length > 0 || (emptied('voided') && before.voided.length > 0))
        const result = writeSections(patch)
        sendJson(res, 200, scoped ? { ...result, ignored: scoped.ignored, rejectedRounds: scoped.rejectedRounds } : result)
        if (recordsCleared) {
          broadcastEvent('records-cleared', result.rev)
          resetRelay()
        } else if (patch && typeof patch === 'object' && (RELAY_INPUTS.some((key) => key in patch) || patch.settings?.draw)) {
          // 存檔已經成功；接力場次的人數只是跟著重算，失敗時不能讓這次存檔看起來沒存到
          try {
            relayRefresh()
          } catch (error) {
            console.error('[relay] 資料變動後重算場次失敗', error)
          }
        }
        if (patch.settings?.flow) broadcastEvent('flow-changed', result.rev)
        return true
      }
    }

    /* ---------------- 作廢中獎記錄 ---------------- */
    if (pathname === '/api/records/void' && req.method === 'POST') {
      // 和名單、獎項一樣只能在電腦上改：手機拿到配對碼不應該能取消別人的中獎
      if (!auth.local) {
        sendJson(res, 403, { error: '作廢中獎記錄只能在執行本程式的電腦上進行' })
        return true
      }
      const input = JSON.parse((await readBody(req, 512 * 1024)).toString('utf8') || '{}')
      try {
        sendJson(res, 200, voidRecords(input))
      } catch (error) {
        if (!(error instanceof VoidError)) throw error
        sendJson(res, error.status, { error: error.message })
      }
      return true
    }

    /* ---------------- 快速匯入（Excel） ---------------- */
    if (pathname.startsWith('/api/quick-import/')) {
      if (await handleQuickImportApi(req, res, pathname, auth)) return true
    }

    /* ---------------- 接力抽獎 ---------------- */
    if (pathname === '/api/relay') {
      if (req.method === 'GET') {
        sendJson(res, 200, url.searchParams.has('fresh') ? relayViewFresh() : relayView())
        return true
      }
      if (req.method === 'POST') {
        const input = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}')
        // 遙控器只有按鈕、跳過、切換環節與結束；自訂場次、刪除進度等只能在電腦上做
        if (!auth.local && !REMOTE_RELAY_ACTIONS.has(input?.action)) {
          sendJson(res, 403, { error: '這個操作只能在執行本程式的電腦上進行', state: relayView() })
          return true
        }
        try {
          sendJson(res, 200, relayAction(input))
        } catch (error) {
          if (!(error instanceof RelayError)) throw error
          sendJson(res, error.status, { error: error.message, state: relayView() })
        }
        return true
      }
    }

    /* ---------------- 投影與 PPT 演示 ---------------- */
    if (pathname === '/api/display-target' && req.method === 'POST') {
      await handleDisplayTarget(req, res)
      return true
    }

    if (pathname === '/api/presentation-control' && req.method === 'POST') {
      await handlePresentationControl(req, res)
      return true
    }

    if (pathname === '/api/presentations' && req.method === 'POST') {
      if (refuseRemoteFileChange(res, auth)) return true
      await handlePresentationUpload(req, res, url)
      return true
    }

    /* ---------------- 資源檔案 ---------------- */
    if (pathname === '/api/assets' && req.method === 'POST') {
      if (refuseRemoteFileChange(res, auth)) return true
      const buffer = await readBody(req, ASSET_LIMIT)
      if (!buffer.length) {
        sendJson(res, 400, { error: '空檔案' })
        return true
      }
      const mimeType = String(req.headers['content-type'] || '').split(';')[0].trim()
      const originalName = url.searchParams.get('name') || ''
      const saved = saveAsset(buffer, mimeType, originalName)
      sendJson(res, 200, { ...saved, url: `/api/assets/${saved.id}` })
      return true
    }

    if (pathname.startsWith('/api/assets/')) {
      const id = decodeURIComponent(pathname.slice('/api/assets/'.length))

      // 只問在不在（匯入備份後檢查缺了哪些檔案）：不必把整個檔案讀進來
      if (req.method === 'HEAD') {
        res.writeHead(assetExists(id) ? 200 : 404)
        res.end()
        return true
      }

      if (req.method === 'GET') {
        const data = readAsset(id)
        if (!data) {
          sendJson(res, 404, { error: '資源不存在' })
          return true
        }
        // 資源 id 是 uuid，內容不會變，可以放心長快取；支援 Range 便於影片無縫循環播放
        sendBufferWithRange(req, res, data, mimeOf(id), 'public, max-age=31536000, immutable')
        return true
      }

      if (req.method === 'DELETE') {
        if (refuseRemoteFileChange(res, auth)) return true
        const ok = deleteAssetFile(id)
        sendJson(res, ok ? 200 : 404, { ok })
        return true
      }
    }

    sendJson(res, 404, { error: `未知介面 ${req.method} ${pathname}` })
    return true
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    return true
  }
}
