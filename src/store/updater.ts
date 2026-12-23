import { create } from 'zustand'
import { authHeaders } from '../lib/remoteAuth'
import { isApiReady } from '../lib/api'
import { toast, toastError } from '../components/Toast'

export type UpdaterStatus =
  | 'idle'
  | 'unsupported'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export type UpdaterMode = 'desktop' | 'web' | 'unpackaged' | 'msix' | 'disabled'

export type UpdaterProgress = {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export type UpdaterState = {
  status: UpdaterStatus
  supported: boolean
  canCheck: boolean
  mode: UpdaterMode
  currentVersion: string
  latestVersion: string | null
  releaseName: string | null
  releaseNotes: string | null
  releaseDate: string | null
  releaseUrl: string
  progress: UpdaterProgress | null
  checkedAt: number | null
  error: string | null
  willInstallOnQuit: boolean
}

type UpdaterStore = {
  info: UpdaterState | null
  loading: boolean
  bannerDismissedVersion: string | null

  init: () => () => void
  refresh: () => Promise<UpdaterState | null>
  checkForUpdates: (opts?: { notify?: boolean }) => Promise<UpdaterState | null>
  downloadUpdate: () => Promise<void>
  installUpdate: () => Promise<void>
  openReleases: () => Promise<void>
  dismissBanner: () => void
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; data: T & { error?: string } }> {
  const res = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: authHeaders(init?.headers as Record<string, string> | undefined),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  return { ok: res.ok, data }
}

export const useUpdater = create<UpdaterStore>((set, get) => ({
  info: null,
  loading: false,
  bannerDismissedVersion: null,

  init: () => {
    if (!isApiReady()) return () => {}

    void get().refresh()

    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<UpdaterState>).detail
      if (detail && typeof detail === 'object' && typeof detail.status === 'string') {
        set({ info: detail })
      }
    }
    window.addEventListener('lucky-night:updater', onEvent)
    return () => {
      window.removeEventListener('lucky-night:updater', onEvent)
    }
  },

  refresh: async () => {
    if (!isApiReady()) return null
    try {
      const { ok, data } = await fetchJson<UpdaterState>('/api/updater/status')
      if (!ok || !data?.status) return null
      set({ info: data })
      return data
    } catch {
      return null
    }
  },

  checkForUpdates: async ({ notify = true } = {}) => {
    if (!isApiReady()) {
      if (notify) toastError('目前未連線到本地服務，無法檢查更新')
      return null
    }
    set({ loading: true })
    try {
      const { ok, data } = await fetchJson<UpdaterState>('/api/updater/check', { method: 'POST' })
      if (!ok) {
        if (notify) toastError(data.error || '檢查更新失敗')
        return null
      }
      set({ info: data, bannerDismissedVersion: null })
      if (notify) {
        if (data.status === 'available' && data.latestVersion) {
          toast(`發現新版本 v${data.latestVersion}`)
        } else if (data.status === 'downloaded' && data.latestVersion) {
          toast(`v${data.latestVersion} 已下載完成，可隨時重啟安裝`)
        } else if (data.status === 'not-available') {
          toast(`目前 v${data.currentVersion} 已是最新版本`)
        } else if (data.status === 'error' && data.error) {
          toastError(data.error)
        }
      }
      return data
    } catch {
      if (notify) toastError('檢查更新請求失敗，請確認本地服務正常執行')
      return null
    } finally {
      set({ loading: false })
    }
  },

  downloadUpdate: async () => {
    if (!isApiReady()) return
    set({ loading: true })
    try {
      const { ok, data } = await fetchJson<UpdaterState & { state?: UpdaterState }>('/api/updater/download', {
        method: 'POST',
      })
      if (!ok) {
        if (data.state) set({ info: data.state })
        toastError(data.error || '啟動下載失敗')
        return
      }
      set({ info: data })
      toast('已開始在後台下載更新包')
    } catch {
      toastError('啟動下載失敗，請檢查網路連線')
    } finally {
      set({ loading: false })
    }
  },

  installUpdate: async () => {
    if (!isApiReady()) return
    set({ loading: true })
    try {
      const { ok, data } = await fetchJson<{ ok?: boolean; state?: UpdaterState }>('/api/updater/install', {
        method: 'POST',
      })
      if (!ok) {
        if (data.state) set({ info: data.state })
        toastError(data.error || '啟動安裝程式失敗')
        return
      }
      toast('正在關閉應用並啟動更新安裝程式…')
    } catch {
      toastError('啟動安裝程式失敗')
    } finally {
      set({ loading: false })
    }
  },

  openReleases: async () => {
    const fallbackUrl = get().info?.releaseUrl || ''
    // 沒有可開啟的網址時不做任何事（本版預設停用更新，沒有發布頁可開）
    const openInTab = (url: string) => {
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
    }
    if (!isApiReady()) {
      openInTab(fallbackUrl)
      return
    }
    try {
      const { ok, data } = await fetchJson<{ opened?: boolean; url?: string }>('/api/updater/open-releases', {
        method: 'POST',
      })
      if (!ok || !data.opened) {
        openInTab(data.url || fallbackUrl)
      }
    } catch {
      openInTab(fallbackUrl)
    }
  },

  dismissBanner: () => {
    const version = get().info?.latestVersion || '__current__'
    set({ bannerDismissedVersion: version })
  },
}))
