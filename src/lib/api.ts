import type { LotteryData, Person, Prize, VoidedRecord, WinRecord } from '../store/types'
import type { RelayInput, RelayPlan, RelayView } from '../store/relay'
import { authHeaders, getStoredRemoteToken } from './remoteAuth'

export {
  authenticateRemote,
  eventsUrl,
  extractUrlToken,
  fetchRemoteInfo,
  getStoredRemoteToken,
  setStoredRemoteToken,
  updateRemoteConfig,
  type RemoteAddress,
  type RemoteDevice,
  type RemoteInfo,
} from './remoteAuth'

/**
 * 後端 API 封裝
 * 服務由本地 Node 程序提供（開發時掛在 Vite dev server 上，生產時是獨立服務），
 * 所以這裡用相對路徑，天然同源，不需要配代理。
 */

export type RemoteState = {
  people?: Person[]
  prizes?: Prize[]
  records?: WinRecord[]
  voided?: VoidedRecord[]
  settings?: Partial<LotteryData>
  rev?: number
  updatedAt?: number
  /** 帶 since 查詢且沒有變更時為 true，不含其他資料 */
  unchanged?: boolean
}

/** appendRecords：只送新增的中獎記錄，由伺服器併入 */
export type StatePatch = RemoteState & { appendRecords?: WinRecord[] }

export type SaveResult = {
  rev: number
  updatedAt: number
  recordsTotal?: number
  /** 別台裝置已先開出結果的輪次，這次送出的同輪記錄沒有採用 */
  conflictRounds?: string[]
  /** 這台是遙控裝置時：超出遙控權限、沒有寫入的欄位（見 server/remote-scope.js） */
  ignored?: string[]
  /** 這台是遙控裝置時：得主不合規則（名單或名額已變動）而整輪沒有採用的輪次 */
  rejectedRounds?: string[]
}

export type UploadedAsset = {
  id: string
  url: string
  size: number
  mimeType: string
}

export type HealthInfo = {
  ok: boolean
  storage?: string
  dataDir?: string
  build?: string
  isLocal?: boolean
  authorized?: boolean
  remoteEnabled?: boolean
  /** 配對碼正確，但電腦鎖定了別支手機 */
  locked?: boolean
  /** 這支手機的 4 碼代號 */
  deviceId?: string
}

/** null = 還沒探測過 */
let apiReady: boolean | null = null
/** 這個視窗是不是開在執行本程式的電腦上（沒有後端的純瀏覽器模式也算） */
let hostClient = true

export async function fetchHealth(): Promise<HealthInfo | null> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store', headers: authHeaders() })
    if (!res.ok) return null
    const data = (await res.json()) as HealthInfo
    apiReady = data?.storage === 'json'
    // 只在伺服器明確回答時更新：手機一時連不上，不能因此把自己當成電腦
    if (apiReady) hostClient = data.isLocal !== false
    return data
  } catch {
    apiReady = false
    return null
  }
}

/**
 * 只有執行本程式的電腦上的視窗可以開獎並寫入中獎記錄；
 * 手機等區域網路上的裝置只送出「開始／停止」（伺服器也不收它們寫的記錄）。
 */
export function isHostClient(): boolean {
  return hostClient
}

export async function detectApi(force = false): Promise<boolean> {
  if (apiReady !== null && !force) return apiReady
  const health = await fetchHealth()
  return health?.storage === 'json'
}

export function isApiReady(): boolean {
  return apiReady === true
}

export async function postLiveMessage(msg: unknown): Promise<boolean> {
  try {
    const res = await fetch('/api/live', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(msg),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function fetchState(since?: number): Promise<RemoteState | null> {
  try {
    const res = await fetch(since === undefined ? '/api/state' : `/api/state?since=${since}`, { cache: 'no-store', headers: authHeaders() })
    if (!res.ok) return null
    return (await res.json()) as RemoteState
  } catch {
    return null
  }
}

export async function patchState(patch: StatePatch): Promise<SaveResult | null> {
  try {
    const res = await fetch('/api/state', {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(patch),
    })
    if (!res.ok) return null
    return (await res.json()) as SaveResult
  } catch {
    return null
  }
}

export type VoidInput = { ids: string[]; removePeople?: boolean; redraw?: boolean }
/** voided：實際作廢的記錄；有 error 時沒有作廢任何一筆 */
export type VoidResult = { voided?: string[]; removedPeople?: number; error?: string }

/** 作廢中獎記錄，由伺服器執行（見 server/void.js） */
export async function postVoid(input: VoidInput): Promise<VoidResult> {
  try {
    const res = await fetch('/api/records/void', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    })
    const data = (await res.json()) as VoidResult
    return res.ok ? data : { error: data.error || '作廢失敗，請再試一次' }
  } catch {
    // 也可能是伺服器已經作廢、只是回應沒送到：不能說「沒有作廢」
    return { error: '連不到抽獎服務，不確定有沒有作廢。請看這筆記錄還在不在，還在的話再試一次' }
  }
}

export async function fetchRelay(fresh = false): Promise<RelayView | null> {
  try {
    const res = await fetch(fresh ? '/api/relay?fresh=1' : '/api/relay', { cache: 'no-store', headers: authHeaders() })
    return res.ok ? ((await res.json()) as RelayView) : null
  } catch {
    return null
  }
}

/** stale：別台裝置已先操作，這次沒有生效 */
export type RelayResult = { view?: RelayView; error?: string; stale?: boolean }

const relayRequest = (body: object) =>
  fetch('/api/relay', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  })

export async function postRelay(body: RelayInput & { action: string; expect?: number }): Promise<RelayResult> {
  try {
    const res = await relayRequest(body)
    const data = await res.json()
    return res.ok ? { view: data as RelayView } : { view: data.state, error: data.error || '接力抽獎操作失敗', stale: res.status === 409 }
  } catch {
    return { error: '連不到抽獎服務，請檢查網路後再按一次' }
  }
}

export async function previewRelay(input: RelayInput): Promise<RelayPlan | null> {
  try {
    const res = await relayRequest({ action: 'preview', ...input })
    return res.ok ? ((await res.json()) as RelayPlan) : null
  } catch {
    return null
  }
}

/** 以原始請求體上傳檔案，避免 multipart 解析開銷 */
export async function uploadAssetFile(file: File): Promise<UploadedAsset | null> {
  try {
    const res = await fetch(`/api/assets?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': file.type || 'application/octet-stream' }),
      body: file,
    })
    if (!res.ok) return null
    const data = (await res.json()) as UploadedAsset & { ok?: boolean }
    return { id: data.id, url: data.url, size: data.size, mimeType: data.mimeType }
  } catch {
    return null
  }
}

export async function uploadPresentation(file: File): Promise<{ slideAssetIds: string[]; pptxAssetId: string }> {
  const res = await fetch(`/api/presentations?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
    body: file,
  })
  const result = await res.json() as { slideAssetIds?: string[]; pptxAssetId?: string; error?: string }
  if (!res.ok || !Array.isArray(result.slideAssetIds) || !result.pptxAssetId) {
    throw new Error(result.error || 'PPTX 匯入失敗')
  }
  return { slideAssetIds: result.slideAssetIds, pptxAssetId: result.pptxAssetId }
}

export type PresentationAction = 'start' | 'goto' | 'next' | 'previous' | 'pause' | 'stop' | 'status'
export type PresentationStatus = { running: boolean; slide: number; count: number; clickIndex?: number; clickCount?: number }

export async function setDisplayTarget(target: 'stage' | 'slides'): Promise<void> {
  const res = await fetch('/api/display-target', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ target }),
  })
  if (!res.ok) throw new Error('投影視窗切換失敗，請檢查本地服務')
}

async function postPresentation(body: Record<string, unknown>): Promise<PresentationStatus> {
  const res = await fetch('/api/presentation-control', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  })
  const result = await res.json() as PresentationStatus & { error?: string }
  if (!res.ok) throw new Error(result.error || 'PowerPoint 放映操作失敗')
  return result
}

export function controlPresentation(action: PresentationAction, assetId: string, page?: number, range?: { start: number; end: number }): Promise<PresentationStatus> {
  return postPresentation({ action, assetId, page, rangeStart: range?.start, rangeEnd: range?.end })
}

/**
 * 翻頁前讀取目前放映到第幾頁，用來決定要「下一步」還是直接跳頁。
 * 一定重新問 PowerPoint：定期查詢的結果伺服器會沿用一小段時間，
 * 主持人剛用簡報筆翻過頁時那份是舊的，照它算會跳過一頁。
 */
export function readPresentationStatus(assetId: string): Promise<PresentationStatus> {
  return postPresentation({ action: 'status', assetId, fresh: true })
}

export async function deleteAssetFile(id: string): Promise<void> {
  try {
    await fetch(`/api/assets/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() })
  } catch {
    /* 資源已不存在時忽略 */
  }
}

/**
 * 這些上傳的檔案（背景圖、音樂、影片、簡報）有哪些不在這台電腦上。只問在不在，不下載內容。
 * 連不到服務、或伺服器回的不是「在／不在」時回傳 null：沒辦法確認，不能當成「都在」。
 */
export async function missingAssetFiles(ids: readonly string[]): Promise<string[] | null> {
  const BATCH = 6
  const exists = async (id: string) => {
    const res = await fetch(apiAssetUrl(id), { method: 'HEAD', headers: authHeaders(), cache: 'no-store' })
    if (res.status !== 200 && res.status !== 404) throw new Error(`無法確認檔案是否存在（${res.status}）`)
    return res.ok
  }
  try {
    let missing: string[] = []
    for (let i = 0; i < ids.length; i += BATCH) {
      const part = ids.slice(i, i + BATCH)
      const found = await Promise.all(part.map(exists))
      missing = [...missing, ...part.filter((_, at) => !found[at])]
    }
    return missing
  } catch {
    return null
  }
}

export function apiAssetUrl(id: string): string {
  const base = `/api/assets/${encodeURIComponent(id)}`
  const token = getStoredRemoteToken()
  return token ? `${base}?token=${encodeURIComponent(token)}` : base
}
