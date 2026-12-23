/**
 * 手機遙控鑑權與權杖管理：配對碼儲存、請求頭注入、SSE/資源 URL 拼接與配對介面。
 */

export type RemoteAddress = {
  address: string
  name: string
  preferred: boolean
  url: string
  plainUrl: string
}

/** 已配對的手機；id 是手機畫面上也會顯示的 4 碼代號 */
export type RemoteDevice = {
  id: string
  label: string
  ip: string
  online: boolean
  locked: boolean
}

export type RemoteInfo = {
  enabled: boolean
  lanListening: boolean
  host: string
  port: number
  token: string
  addresses: RemoteAddress[]
  primaryUrl: string
  primaryPlainUrl: string
  /** 只有電腦本機拿得到 */
  devices?: RemoteDevice[]
}

const REMOTE_TOKEN_KEY = 'lucky_night_remote_token'
let cachedToken = ''

export function getStoredRemoteToken(): string {
  if (cachedToken) return cachedToken
  try {
    cachedToken = sessionStorage.getItem(REMOTE_TOKEN_KEY) || ''
  } catch {
    cachedToken = ''
  }
  return cachedToken
}

export function setStoredRemoteToken(token: string): void {
  const clean = token.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  cachedToken = clean
  try {
    if (clean) sessionStorage.setItem(REMOTE_TOKEN_KEY, clean)
    else sessionStorage.removeItem(REMOTE_TOKEN_KEY)
  } catch {
    /* 隱私模式忽略 */
  }
}

export function extractUrlToken(): string {
  try {
    const searchToken = new URLSearchParams(window.location.search).get('token')
    if (searchToken) return searchToken
    const hash = window.location.hash || ''
    const q = hash.indexOf('?')
    if (q >= 0) {
      const hashToken = new URLSearchParams(hash.slice(q + 1)).get('token')
      if (hashToken) return hashToken
    }
  } catch {
    /* 忽略解析異常 */
  }
  return ''
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getStoredRemoteToken()
  if (!token) return extra ? { ...extra } : {}
  return { ...(extra ?? {}), 'X-Remote-Token': token }
}

export function eventsUrl(): string {
  const token = getStoredRemoteToken()
  return token ? `/api/events?token=${encodeURIComponent(token)}` : '/api/events'
}

export async function authenticateRemote(token: string): Promise<{ ok: boolean; error?: string; status?: number }> {
  try {
    const res = await fetch('/api/remote/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    // 423：配對碼正確，但電腦鎖定了別支手機。先記住配對碼，解除鎖定後可自動恢復
    if (res.status === 423) setStoredRemoteToken(token)
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || '配對失敗，請核對配對碼' }
    }
    setStoredRemoteToken(token)
    return { ok: true, status: 200 }
  } catch {
    return { ok: false, error: '無法連線到電腦服務，請確認手機與電腦在同一區域網路' }
  }
}

export async function fetchRemoteInfo(): Promise<RemoteInfo | null> {
  try {
    const res = await fetch('/api/remote/info', { cache: 'no-store', headers: authHeaders() })
    if (!res.ok) return null
    return (await res.json()) as RemoteInfo
  } catch {
    return null
  }
}

export async function updateRemoteConfig(patch: { enabled?: boolean; resetToken?: boolean; lockDevice?: string | null }): Promise<RemoteInfo | null> {
  try {
    const res = await fetch('/api/remote/config', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(patch),
    })
    if (!res.ok) return null
    return (await res.json()) as RemoteInfo
  } catch {
    return null
  }
}
