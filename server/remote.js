/**
 * 手機區域網路遙控：網路卡位址發現、配對碼鑑權與執行態開關。
 *
 * 安全邊界：
 *   - 本機迴環請求（127.0.0.1 / ::1）預設完全放行，不影響桌面版視窗與本地瀏覽器使用。
 *   - 所有 /api 請求都必須來自本程式自己的頁面（見 isTrustedRequestSource），
 *     否則使用者瀏覽的任何網站都能借用「本機完全放行」讀寫抽獎資料。
 *   - 區域網路其它裝置必須持有目前會話配對碼（Cookie / Header / Query），且受遙控總開關控制。
 *   - 配對碼是所有手機共用的；鎖定單一手機時改看每台裝置各自的識別 Cookie，
 *     有配對碼但不是被鎖定的那一台，一律拒絕。鎖定與配對碼一樣只存在記憶體，重新啟動後失效。
 */

import crypto from 'node:crypto'
import os from 'node:os'

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const TOKEN_LENGTH = 8
const COOKIE_NAME = 'ln_remote_token'
const DEVICE_COOKIE_NAME = 'ln_remote_device'
const DEVICE_COOKIE_MAX_AGE = 7 * 24 * 3600
const MAX_DEVICES = 100
const VIRTUAL_IFACE_RE = /virtual|vmware|vbox|vethernet|wsl|docker|hyper-v|tailscale|zerotier|tun|tap|utun|wg\d|hamachi|loopback/i

let remoteEnabled = true
let remoteToken = generateToken()
let boundHost = '0.0.0.0'
let boundPort = 0

/**
 * 已配對的裝置。key 是只存在該裝置 HttpOnly Cookie 裡的密鑰，不會出現在任何回應內容；
 * id 是給人看的 4 碼代號，手機與管理端都會顯示，用來辨認是哪一支。
 * @type {Map<string, { id: string, label: string, ip: string }>}
 */
const devices = new Map()
let lockedDevice = null

export function generateToken(length = TOKEN_LENGTH) {
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i += 1) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length]
  }
  return out
}

export function normalizeToken(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function setServerBinding({ host, port } = {}) {
  if (host !== undefined) boundHost = host || '0.0.0.0'
  if (typeof port === 'number' && port > 0) boundPort = port
}

export function getRemoteState() {
  return { enabled: remoteEnabled, token: remoteToken, host: boundHost, port: boundPort }
}

export function setRemoteEnabled(enabled) {
  remoteEnabled = Boolean(enabled)
  return remoteEnabled
}

export function rotateRemoteToken() {
  remoteToken = generateToken()
  return remoteToken
}

export function isLoopbackAddress(address) {
  // 連線中斷後讀不到位址：不能當成本機，否則送出請求就斷線的裝置會被當成這台電腦
  if (!address) return false
  const raw = String(address).trim().toLowerCase()
  return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1' || raw.startsWith('127.')
}

export function isLoopbackRequest(req) {
  return isLoopbackAddress(req?.socket?.remoteAddress)
}

function parseHost(value) {
  try {
    return new URL(`http://${value}`)
  } catch {
    return null
  }
}

/**
 * 擋掉其他網站借用瀏覽器發出的請求（CSRF / 跨來源讀取 / DNS rebinding）：
 *   - 本機連線的 Host 必須是 localhost / 127.x / ::1，避免惡意網域解析到 127.0.0.1；
 *   - 帶 Origin 時必須與 Host 相同；
 *   - 瀏覽器標示為跨站（Sec-Fetch-Site）的請求一律拒絕，涵蓋不帶 Origin 的 GET。
 * 非瀏覽器用戶端不帶 Origin / Sec-Fetch-Site，不受影響。
 */
export function isTrustedRequestSource(req) {
  const headers = req?.headers ?? {}
  const host = parseHost(headers.host)
  if (!headers.host || !host) return false

  if (isLoopbackRequest(req)) {
    const name = host.hostname.replace(/^\[|\]$/g, '')
    if (name !== 'localhost' && name !== '::1' && !/^127(\.\d{1,3}){3}$/.test(name)) return false
  }

  const site = headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return false

  if (headers.origin !== undefined) {
    try {
      if (new URL(headers.origin).host !== host.host) return false
    } catch {
      return false // 包含 Origin: null（沙箱頁面、本機 HTML 檔）
    }
  }
  return true
}

function parseCookies(header) {
  const map = new Map()
  if (!header) return map
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (key) {
      try {
        map.set(key, decodeURIComponent(val))
      } catch {
        map.set(key, val)
      }
    }
  }
  return map
}

export function extractToken(req, url) {
  const headerToken = req?.headers?.['x-remote-token']
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken

  const auth = req?.headers?.authorization
  if (typeof auth === 'string' && /^bearer\s+/i.test(auth)) {
    return auth.replace(/^bearer\s+/i, '').trim()
  }

  const queryToken = url?.searchParams?.get('token')
  if (queryToken) return queryToken

  const cookies = parseCookies(req?.headers?.cookie)
  return cookies.get(COOKIE_NAME) || ''
}

export function verifyToken(candidate) {
  const a = Buffer.from(normalizeToken(candidate), 'utf8')
  const b = Buffer.from(normalizeToken(remoteToken), 'utf8')
  if (a.length === 0 || a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function authorizeRemoteRequest(req, url) {
  if (isLoopbackRequest(req)) return { ok: true, local: true }
  if (!remoteEnabled) {
    return { ok: false, local: false, status: 403, error: '電腦端已暫停手機遙控，請在管理後台重新開啟' }
  }
  const token = extractToken(req, url)
  if (!verifyToken(token)) {
    return { ok: false, local: false, status: 401, error: '配對碼無效或已更新，請重新掃碼或輸入配對碼' }
  }
  const device = findDevice(req)
  if (isLockedOut(device)) return { ok: false, local: false, status: 423, locked: true, error: LOCKED_MESSAGE }
  return { ok: true, local: false, device }
}

export const LOCKED_MESSAGE = '電腦端已鎖定由另一支手機操作'

function findDevice(req) {
  return devices.get(parseCookies(req?.headers?.cookie).get(DEVICE_COOKIE_NAME) || '')
}

function isLockedOut(device) {
  return lockedDevice !== null && device !== lockedDevice
}

function deviceLabel(userAgent) {
  const ua = String(userAgent || '')
  if (/iphone/i.test(ua)) return 'iPhone'
  if (/ipad/i.test(ua)) return 'iPad'
  if (/android/i.test(ua)) return /mobile/i.test(ua) ? 'Android 手機' : 'Android 平板'
  if (/windows/i.test(ua)) return 'Windows 電腦'
  if (/macintosh/i.test(ua)) return 'Mac 或 iPad'
  return '其他裝置'
}

const authCookie = (token) =>
  `${COOKIE_NAME}=${encodeURIComponent(normalizeToken(token))}; Path=/; SameSite=Lax; HttpOnly`

/** 確保已通過配對碼驗證的裝置有自己的識別；呼叫前必須先確認它沒有被鎖定擋下 */
function registerDevice(req) {
  const existing = findDevice(req)
  if (existing) return { device: existing, cookies: [] }

  if (devices.size >= MAX_DEVICES) {
    for (const [secret, item] of devices) {
      if (item === lockedDevice) continue
      devices.delete(secret)
      break
    }
  }
  const used = new Set([...devices.values()].map((item) => item.id))
  let id = generateToken(4)
  while (used.has(id)) id = generateToken(4)
  const secret = crypto.randomBytes(24).toString('hex')
  const device = {
    id,
    label: deviceLabel(req?.headers?.['user-agent']),
    ip: String(req?.socket?.remoteAddress || '').replace(/^::ffff:/i, ''),
  }
  devices.set(secret, device)
  return {
    device,
    cookies: [`${DEVICE_COOKIE_NAME}=${secret}; Path=/; Max-Age=${DEVICE_COOKIE_MAX_AGE}; SameSite=Lax; HttpOnly`],
  }
}

/** 配對碼已驗證正確：記住配對碼並登記裝置。被鎖定擋下的裝置只記住配對碼，解除鎖定後可自動恢復。 */
export function pairDevice(req, res, token) {
  if (isLockedOut(findDevice(req))) {
    res.setHeader('Set-Cookie', [authCookie(token)])
    return null
  }
  const { device, cookies } = registerDevice(req)
  res.setHeader('Set-Cookie', [authCookie(token), ...cookies])
  return device
}

/** 已授權但還沒有裝置識別時補發（例如手機清過 Cookie、但頁面還記得配對碼） */
export function ensureDevice(req, res) {
  const { device, cookies } = registerDevice(req)
  if (cookies.length) res.setHeader('Set-Cookie', cookies)
  return device
}

/** 鎖定只由指定裝置操作；傳 null 解除。找不到裝置時回傳 false，不改變目前狀態。 */
export function setLockedDevice(id) {
  if (id === null) {
    lockedDevice = null
    return true
  }
  const device = [...devices.values()].find((item) => item.id === id)
  if (!device) return false
  lockedDevice = device
  return true
}

/** 管理端清單：目前連線中的裝置，加上被鎖定的那一台（即使暫時離線） */
export function listDevices(onlineIds) {
  return [...devices.values()]
    .map((item) => ({ ...item, online: onlineIds.has(item.id), locked: item === lockedDevice }))
    .filter((item) => item.online || item.locked)
}

function subnetScore(ip, ifaceName) {
  let score = 0
  if (ip.startsWith('192.168.')) score += 100
  else if (ip.startsWith('10.')) score += 80
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 70
  else if (ip.startsWith('169.254.')) score -= 100
  else score += 20

  if (VIRTUAL_IFACE_RE.test(ifaceName)) score -= 60
  if (/wi-?fi|wlan|en0|eth|乙太網|以太网|無線|无线/i.test(ifaceName)) score += 25
  return score
}

export function listLanAddresses() {
  const ifaces = os.networkInterfaces()
  const found = []
  const seen = new Set()

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (!entry || entry.internal) continue
      const family = typeof entry.family === 'string' ? entry.family : entry.family === 4 ? 'IPv4' : 'IPv6'
      if (family !== 'IPv4') continue
      if (seen.has(entry.address)) continue
      seen.add(entry.address)
      found.push({
        address: entry.address,
        name,
        score: subnetScore(entry.address, name),
      })
    }
  }

  found.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address))
  const nonLinkLocal = found.filter((item) => !item.address.startsWith('169.254.'))
  const list = nonLinkLocal.length ? nonLinkLocal : found
  return list.map(({ address, name }, index) => ({ address, name, preferred: index === 0 }))
}

function resolvePort(req) {
  if (boundPort > 0) return boundPort
  const hostHeader = String(req?.headers?.host || '')
  const match = hostHeader.match(/:(\d+)$/)
  if (match) return Number(match[1])
  const localPort = req?.socket?.localPort
  if (typeof localPort === 'number' && localPort > 0) return localPort
  return Number(process.env.PORT) || 5273
}

/** 區域網路上其他裝置連到這台電腦要用的位址（http://IP:埠），最適合的排第一個 */
export function listLanOrigins(req) {
  const port = resolvePort(req)
  return listLanAddresses().map((item) => ({ ...item, origin: `http://${item.address}:${port}` }))
}

export function isLanListening() {
  const h = String(boundHost || '').trim().toLowerCase()
  return h !== '127.0.0.1' && h !== 'localhost' && h !== '::1'
}

export function buildRemoteInfo(req) {
  const port = resolvePort(req)
  const addresses = listLanAddresses()
  const lanListening = isLanListening()
  const urls = addresses.map((item) => ({
    ...item,
    url: `http://${item.address}:${port}/#/remote?token=${encodeURIComponent(remoteToken)}`,
    plainUrl: `http://${item.address}:${port}/#/remote`,
  }))
  return {
    enabled: remoteEnabled,
    lanListening,
    host: boundHost,
    port,
    token: remoteToken,
    addresses: urls,
    primaryUrl: urls[0]?.url || '',
    primaryPlainUrl: urls[0]?.plainUrl || '',
  }
}
