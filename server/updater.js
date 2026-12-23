/**
 * 自動更新伺服器端橋接層：
 * - 本版預設停用更新（createDisabledUpdaterController），執行時不會連線到任何更新伺服器。
 * - 其餘更新邏輯沿用原專案並保留測試，供日後接上自己的更新來源時使用；
 *   程式裡沒有原專案的網址：版本資訊查本專案的 GitHub Releases，自己的下載網站由呼叫端以 siteUrl 傳入。
 * - 所有狀態變更透過 /api/events SSE 即時廣播給管理後台，不打擾大螢幕端。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sendJson } from './http.js'
import { broadcastRaw } from './sse.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PKG_PATH = path.join(__dirname, '..', 'package.json')

export const REPO_OWNER = 'Sphered0166'
export const REPO_NAME = 'LuckyDraw'
export const GITHUB_RELEASES_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`
export const DEFAULT_RELEASES_URL = GITHUB_RELEASES_URL
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`

export function readPackageVersion(pkgPath = PKG_PATH) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

export function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/i, '')
}

/** 比較三段語義化版本號：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const clean = normalizeVersion(v).split('-')[0]
    const parts = clean.split('.').map((n) => Number.parseInt(n, 10))
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0]
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1
    if (pa[i] < pb[i]) return -1
  }
  return 0
}

function trimSiteUrl(siteUrl) {
  return String(siteUrl || '').trim().replace(/\/+$/, '')
}

/** 版本說明的連結：有自己的下載網站就指向它，否則指向本專案的 GitHub Releases */
export function buildReleaseTagUrl(version, siteUrl = '') {
  const clean = normalizeVersion(version)
  const site = trimSiteUrl(siteUrl)
  if (site) return clean ? `${site}/#release-notes` : site
  return clean ? `${GITHUB_RELEASES_URL}/tag/v${clean}` : GITHUB_RELEASES_URL
}

/** 將 Release Notes（可能為字串、HTML 或陣列）正規化為適合後台展示的純文字摘要 */
export function formatReleaseNotes(notes) {
  if (!notes) return null
  let text = ''
  if (typeof notes === 'string') {
    text = notes
  } else if (Array.isArray(notes)) {
    text = notes
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object') {
          const head = item.version ? `v${normalizeVersion(item.version)}` : ''
          const body = typeof item.note === 'string' ? item.note : ''
          return [head, body].filter(Boolean).join('\n')
        }
        return ''
      })
      .filter(Boolean)
      .join('\n\n')
  }
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!text) return null
  return text.length > 1600 ? `${text.slice(0, 1600).trimEnd()}…` : text
}

export function createInitialUpdaterState({
  currentVersion = readPackageVersion(),
  supported = false,
  canCheck = true,
  mode = 'web',
  status = 'idle',
} = {}) {
  return {
    status,
    supported,
    canCheck,
    mode,
    currentVersion: normalizeVersion(currentVersion),
    latestVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseDate: null,
    releaseUrl: DEFAULT_RELEASES_URL,
    progress: null,
    checkedAt: null,
    error: null,
    willInstallOnQuit: false,
  }
}

/**
 * 本版預設使用的控制器：停用更新，完全不連線。
 * 原專案的更新來源是原作者的網站，更新會把本繁體版覆蓋回原版，因此不再使用。
 * 日後若有自己的更新來源，可改回 createWebUpdaterController / electron/updater.js，並以 siteUrl 傳入自己的下載網站。
 */
export function createDisabledUpdaterController({ currentVersion = readPackageVersion() } = {}) {
  const state = {
    ...createInitialUpdaterState({ currentVersion, canCheck: false, mode: 'disabled', status: 'unsupported' }),
    releaseUrl: '',
  }
  const reject = async () => {
    throw new Error('本版本已停用軟體更新')
  }
  return {
    getState: () => state,
    checkForUpdates: async () => state,
    downloadUpdate: reject,
    installUpdate: reject,
    openReleases: async () => ({ opened: false, url: '' }),
  }
}

export function formatUpdaterError(err) {
  const raw = err instanceof Error ? err.message : String(err || '')
  if (!raw) return '檢查更新失敗，請稍後重試'
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|fetch failed/i.test(raw)) {
    return '無法連線更新伺服器，請檢查網路連線，或開啟官網下載頁手動取得'
  }
  if (/403|rate limit/i.test(raw)) {
    return '更新介面請求受限，請稍後再試或開啟官網下載頁手動取得'
  }
  if (/404|Cannot find latest\.yml|latest\.yml/i.test(raw)) {
    return '暫未找到可用的自動更新清單（latest.yml），請開啟官網下載頁手動下載'
  }
  if (/ERR_UPDATER_INVALID_SIGNATURE|not signed/i.test(raw)) {
    return '安裝檔簽章驗證未通過，已自動中止更新'
  }
  if (/sha512|checksum/i.test(raw)) {
    return '安裝檔完整性驗證失敗，請重新下載更新'
  }
  return raw.length > 180 ? `${raw.slice(0, 180)}…` : raw
}

/** 從自己的下載網站 release.json 拉取版本後設資料（包含更新日誌）；沒有設定網站或失敗時返回 null */
export async function fetchOfficialReleaseMeta({
  siteUrl = '',
  fetchImpl = globalThis.fetch,
  currentVersion = '0.0.0',
  timeoutMs = 8000,
} = {}) {
  const site = trimSiteUrl(siteUrl)
  if (!site || typeof fetchImpl !== 'function') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${site}/release.json?t=${Date.now()}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': `LuckyNight/${normalizeVersion(currentVersion)}`,
      },
      signal: controller.signal,
    })
    if (!res.ok) return null
    const data = await res.json()
    const version = normalizeVersion(data?.version || data?.tag || '')
    if (!version) return null
    return {
      version,
      releaseName: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : `v${version}`,
      releaseNotes: formatReleaseNotes(data.notes || data.body),
      releaseDate: data.releaseDate || data.publishedAt || null,
      releaseUrl: data.siteUrl || site,
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** 建立非 Electron（網頁/開發態）下的只讀更新檢查控制器（有設定 siteUrl 時優先讀它的 release.json，否則查 GitHub Releases） */
export function createWebUpdaterController({
  currentVersion = readPackageVersion(),
  mode = 'web',
  siteUrl = '',
  fetchImpl = globalThis.fetch,
  onStateChange = () => {},
} = {}) {
  let state = createInitialUpdaterState({
    currentVersion,
    supported: false,
    canCheck: true,
    mode,
    status: 'idle',
  })
  let pendingCheck = null

  const update = (patch) => {
    state = { ...state, ...patch }
    onStateChange(state)
    return state
  }

  return {
    getState: () => state,
    async checkForUpdates({ silent = false } = {}) {
      if (pendingCheck) return pendingCheck
      pendingCheck = (async () => {
        update({ status: 'checking', error: null })
        try {
          let meta = await fetchOfficialReleaseMeta({ siteUrl, fetchImpl, currentVersion: state.currentVersion })
          if (!meta) {
            const controller = new AbortController()
            const timer = setTimeout(() => controller.abort(), 12000)
            let res
            try {
              res = await fetchImpl(LATEST_RELEASE_API, {
                headers: {
                  Accept: 'application/vnd.github+json',
                  'User-Agent': `LuckyNight/${state.currentVersion}`,
                },
                signal: controller.signal,
              })
            } finally {
              clearTimeout(timer)
            }
            if (!res.ok) {
              throw new Error(`HTTP ${res.status}`)
            }
            const data = await res.json()
            const latestVersion = normalizeVersion(data.tag_name || data.name || '')
            meta = {
              version: latestVersion,
              releaseName: data.name || (latestVersion ? `v${latestVersion}` : null),
              releaseNotes: formatReleaseNotes(data.body),
              releaseDate: data.published_at || null,
              releaseUrl: data.html_url || GITHUB_RELEASES_URL,
            }
          }

          const latestVersion = meta.version
          const checkedAt = Date.now()
          if (latestVersion && compareVersions(latestVersion, state.currentVersion) > 0) {
            return update({
              status: 'available',
              latestVersion,
              releaseName: meta.releaseName || `v${latestVersion}`,
              releaseNotes: meta.releaseNotes,
              releaseDate: meta.releaseDate,
              releaseUrl: meta.releaseUrl || DEFAULT_RELEASES_URL,
              checkedAt,
              error: null,
            })
          }
          return update({
            status: 'not-available',
            latestVersion: latestVersion || state.currentVersion,
            releaseName: meta.releaseName || null,
            releaseNotes: null,
            releaseDate: meta.releaseDate || null,
            releaseUrl: meta.releaseUrl || DEFAULT_RELEASES_URL,
            checkedAt,
            error: null,
          })
        } catch (err) {
          if (silent) {
            return update({ status: 'idle', error: null })
          }
          return update({
            status: 'error',
            checkedAt: Date.now(),
            error: formatUpdaterError(err),
          })
        } finally {
          pendingCheck = null
        }
      })()
      return pendingCheck
    },
    async downloadUpdate() {
      throw new Error('目前執行在非安裝檔模式下，請點選「官網下載頁」取得最新安裝檔')
    },
    async installUpdate() {
      throw new Error('目前執行在非安裝檔模式下，請手動執行下載的安裝檔完成升級')
    },
    async openReleases() {
      return { opened: false, url: state.releaseUrl || DEFAULT_RELEASES_URL }
    },
  }
}

let lastProgressBroadcastAt = 0
let lastProgressBroadcastPercent = -1

function emitUpdaterState(state) {
  if (state.status === 'downloading' && state.progress) {
    const now = Date.now()
    const pct = Math.floor(state.progress.percent || 0)
    if (pct < 100 && pct === lastProgressBroadcastPercent && now - lastProgressBroadcastAt < 250) {
      return
    }
    lastProgressBroadcastAt = now
    lastProgressBroadcastPercent = pct
  } else {
    lastProgressBroadcastAt = 0
    lastProgressBroadcastPercent = -1
  }
  broadcastRaw('updater', state)
}

let activeController = createDisabledUpdaterController()

/** 供 Electron 主程序註冊桌面版自動更新控制器；傳 null 可恢復預設的停用狀態（便於測試） */
export function setUpdaterController(controller) {
  if (controller) {
    activeController = controller
    emitUpdaterState(controller.getState())
  } else {
    activeController = createDisabledUpdaterController()
  }
}

export function getUpdaterState() {
  return activeController.getState()
}

export function notifyUpdaterState(state) {
  emitUpdaterState(state)
}

/** 處理 /api/updater/* 路由 */
export async function handleUpdaterApi(req, res, pathname, auth) {
  if (pathname === '/api/updater/status' && req.method === 'GET') {
    sendJson(res, 200, activeController.getState())
    return true
  }

  if (pathname === '/api/updater/check' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '僅本機電腦可以檢查軟體更新' })
      return true
    }
    const next = await activeController.checkForUpdates({ silent: false })
    sendJson(res, 200, next)
    return true
  }

  if (pathname === '/api/updater/download' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '僅本機電腦可以下載軟體更新' })
      return true
    }
    try {
      const next = await activeController.downloadUpdate()
      sendJson(res, 200, next)
    } catch (err) {
      sendJson(res, 400, { error: formatUpdaterError(err), state: activeController.getState() })
    }
    return true
  }

  if (pathname === '/api/updater/install' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '僅本機電腦可以重啟安裝更新' })
      return true
    }
    try {
      const result = await activeController.installUpdate()
      sendJson(res, 200, result || { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: formatUpdaterError(err), state: activeController.getState() })
    }
    return true
  }

  if (pathname === '/api/updater/open-releases' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '僅本機電腦可以開啟發布頁' })
      return true
    }
    const result = await activeController.openReleases()
    sendJson(res, 200, result)
    return true
  }

  return false
}
