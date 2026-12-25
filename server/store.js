/**
 * JSON 檔案儲存
 *
 * 資料目錄結構與職責：
 *   data/people.json    參與抽獎的成員名單
 *   data/prizes.json    獎項配置
 *   data/records.json   中獎記錄（每開一輪追加）
 *   data/settings.json  大螢幕文案 / 背景 / 音訊 / 抽獎規則
 *   data/relay.json     進行中的接力抽獎進度（見 relay.js）
 *   data/assets/        上傳的背景圖與背景音樂原檔案
 *   data/_meta.json     版本號與更新時間，用於多端同步比對
 *
 * 這些檔案都是給人看的：格式化縮排、UTF-8、可直接用編輯器改。
 * 服務只在檔案缺失時寫入預設值，絕不覆蓋已有內容。
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { defaultPeople, defaultPrizes, defaultRecords, defaultSettings, defaultVoided } from './defaults.js'

const ROOT = process.cwd()
// 桌面版把資料放到 Windows 使用者目錄，避免安裝目錄無寫入許可權；
// Web / 開發模式仍沿用專案根目錄下的 data/。
export const DATA_DIR = process.env.LUCKY_NIGHT_DATA_DIR
  ? path.resolve(process.env.LUCKY_NIGHT_DATA_DIR)
  : path.join(ROOT, 'data')
export const ASSETS_DIR = path.join(DATA_DIR, 'assets')

const SECTION_FILES = {
  people: 'people.json',
  prizes: 'prizes.json',
  records: 'records.json',
  // 作廢的中獎記錄：不計入名額與中獎次數，留著備查
  voided: 'voided.json',
  settings: 'settings.json',
}

const META_FILE = path.join(DATA_DIR, '_meta.json')

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.mkdirSync(ASSETS_DIR, { recursive: true })
}

export function readJson(file, fallback) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    // 檔案存在但暫時讀不到（防毒、同步軟體占用）：必須報錯，不能當成沒有資料而換成示範名單
    throw error
  }
  try {
    return parseJson(raw)
  } catch {
    return recoverJson(file, fallback)
  }
}

/** 記事本存檔會在開頭加 BOM，不算損壞 */
const parseJson = (raw) => JSON.parse(raw.replace(/^\uFEFF/, ''))

/** 檔案內容損壞（斷電、手動改壞）：留存原檔供人工搶救，並還原成上一份備份 */
function recoverJson(file, fallback) {
  console.error(`資料檔損壞，改用備份：${file}`)
  fs.copyFileSync(file, `${file}.corrupt`)
  let value = fallback
  try {
    value = parseJson(fs.readFileSync(`${file}.bak`, 'utf8'))
  } catch {
    /* 沒有可用的備份 */
  }
  replaceFile(file, value)
  return value
}

export function writeJson(file, value) {
  ensureDirs()
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`)
  replaceFile(file, value)
}

/** 先寫臨時檔案並確實落碟再改名，避免寫到一半或突然斷電時留下半截 JSON */
function replaceFile(file, value) {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flush: true })
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (error) {
      // Windows 上檔案可能剛好被防毒掃描占用，稍等再試
      if (attempt >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt)
    }
  }
}

/** 首次執行時補齊缺失的資料檔案 */
export function ensureData() {
  ensureDirs()

  const defaults = {
    people: defaultPeople,
    prizes: defaultPrizes,
    records: defaultRecords,
    voided: defaultVoided,
    settings: defaultSettings,
  }

  for (const [key, file] of Object.entries(SECTION_FILES)) {
    const full = path.join(DATA_DIR, file)
    if (!fs.existsSync(full)) writeJson(full, defaults[key]())
  }

  if (!fs.existsSync(META_FILE)) {
    writeJson(META_FILE, { rev: 1, updatedAt: Date.now() })
  }
}

export function readMeta() {
  const meta = readJson(META_FILE, { rev: 1, updatedAt: Date.now() })
  return { rev: Number(meta.rev) || 1, updatedAt: Number(meta.updatedAt) || Date.now() }
}

function bumpMeta() {
  const meta = readMeta()
  const next = { rev: meta.rev + 1, updatedAt: Date.now() }
  writeJson(META_FILE, next)
  return next
}

/** 作廢清單。檔案內容不是清單（手動改壞）時當成沒有，不能讓抽獎跟著失敗 */
function readVoided() {
  const list = readJson(path.join(DATA_DIR, SECTION_FILES.voided), defaultVoided())
  return Array.isArray(list) ? list : []
}

export function readAll() {
  ensureData()
  const meta = readMeta()
  return {
    people: readJson(path.join(DATA_DIR, SECTION_FILES.people), defaultPeople()),
    prizes: readJson(path.join(DATA_DIR, SECTION_FILES.prizes), defaultPrizes()),
    records: readJson(path.join(DATA_DIR, SECTION_FILES.records), defaultRecords()),
    voided: readVoided(),
    settings: readJson(path.join(DATA_DIR, SECTION_FILES.settings), defaultSettings()),
    rev: meta.rev,
    updatedAt: meta.updatedAt,
  }
}

/** 放映位置只屬於目前演出會話，重新啟動服務時從抽獎大螢幕開始。 */
export function clearActiveFlowCue(keepStepId) {
  const file = path.join(DATA_DIR, SECTION_FILES.settings)
  const settings = readJson(file, defaultSettings())
  const flow = settings.flow
  if (!flow || !flow.activeStepId) return false
  if (flow.activeStepId === keepStepId) return false // 接力抽到一半重開程式，停在原本的環節
  writeSections({ settings: { flow: { ...flow, activeStepId: null, slideIndex: 0 } } })
  return true
}

/**
 * 增量寫入：只寫入磁碟用戶端真正傳上來的那幾個 section，
 * 避免每抽一次獎就把整份名單重寫一遍。
 */
export function writeSections(patch) {
  ensureData()
  const written = []

  // 作廢時先寫作廢清單、再寫中獎記錄：寫到一半失敗，記錄頂多兩邊都有（再作廢一次就補齊），不會兩邊都沒有
  for (const key of ['voided', 'records', 'people', 'prizes']) {
    if (patch[key] === undefined) continue
    if (!Array.isArray(patch[key])) throw new Error(`${key} 必須是陣列`)
    writeJson(path.join(DATA_DIR, SECTION_FILES[key]), patch[key])
    written.push(key)
  }

  // 開獎只送新增的記錄，由這裡併入：用戶端手上的舊記錄不完整時，也不會蓋掉別台裝置寫入的得主
  let appended
  if (Array.isArray(patch.appendRecords)) {
    const file = path.join(DATA_DIR, SECTION_FILES.records)
    const current = readJson(file, defaultRecords())
    const ids = new Set(current.map((r) => r.id))
    const rounds = new Set(current.map((r) => r.round))
    // 已經作廢的記錄也算看過：畫面較舊的視窗重送時，不能把它加回來
    for (const r of readVoided()) if (r?.id !== undefined) ids.add(r.id)
    const incoming = patch.appendRecords.filter((r) => r && !ids.has(r.id)) // 重送的不重複寫入
    // 同一輪只認第一份結果，避免兩台裝置同時收尾時抽出兩組得主
    const conflictRounds = [...new Set(incoming.filter((r) => rounds.has(r.round)).map((r) => r.round))]
    const accepted = incoming.filter((r) => !rounds.has(r.round))
    if (accepted.length) {
      writeJson(file, [...current, ...accepted])
      written.push('records')
    }
    appended = { recordsTotal: current.length + accepted.length, conflictRounds }
  }

  if (patch.settings && typeof patch.settings === 'object') {
    const file = path.join(DATA_DIR, SECTION_FILES.settings)
    const current = readJson(file, defaultSettings())
    // 頂層淺合併：只覆蓋傳上來的子項（copy / audio / background / draw / ...）
    const merged = { ...current, ...patch.settings }
    writeJson(file, merged)
    written.push('settings')
  }

  const meta = written.length ? bumpMeta() : readMeta()
  return { ok: true, written, rev: meta.rev, updatedAt: meta.updatedAt, ...appended }
}

/* ------------------------------------------------------------------ */
/* 資源檔案（背景圖 / 背景音樂）                                        */
/* ------------------------------------------------------------------ */

const EXT_BY_TYPE = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogv',
  'video/quicktime': '.mov',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
}

/** 只允許字母數字、下劃線、短橫線、點，防止目錄穿越 */
function safeAssetId(id) {
  return /^[A-Za-z0-9._-]+$/.test(id) ? id : null
}

/** 簡報原檔會交給 PowerPoint 開啟，只能經由類型判定取得這個副檔名，不能單靠檔名 */
const PPTX_EXT = '.pptx'

export function saveAsset(buffer, mimeType, originalName = '') {
  ensureDirs()
  // 瀏覽器有時不給類型（例如部分 .flac / .mov）：只在副檔名是認得的媒體格式時才沿用
  const fromName = path.extname(originalName).toLowerCase()
  const known = Object.hasOwn(MIME_BY_EXT, fromName) && fromName !== PPTX_EXT
  const ext = EXT_BY_TYPE[mimeType] || (known ? fromName : '.bin')
  const id = `${randomUUID()}${ext}`
  fs.writeFileSync(path.join(ASSETS_DIR, id), buffer)
  return { id, size: buffer.length, mimeType }
}

export function readAsset(id) {
  const safe = safeAssetId(id)
  if (!safe) return null
  const full = path.join(ASSETS_DIR, safe)
  // 再確認一次解析後的路徑仍在 assets 目錄內
  if (!full.startsWith(ASSETS_DIR)) return null
  try {
    return fs.readFileSync(full)
  } catch {
    return null
  }
}

/** 上傳的檔案在不在；只看檔案系統，不把內容讀進來 */
export function assetExists(id) {
  const safe = safeAssetId(id)
  if (!safe) return false
  const full = path.join(ASSETS_DIR, safe)
  if (!full.startsWith(ASSETS_DIR + path.sep)) return false
  try {
    return fs.statSync(full).isFile()
  } catch {
    return false
  }
}

export function assetPath(id) {
  const safe = safeAssetId(id)
  if (!safe || !/^[0-9a-f-]{36}\.pptx$/i.test(safe)) return null
  const full = path.join(ASSETS_DIR, safe)
  return fs.existsSync(full) ? full : null
}

export function deleteAssetFile(id) {
  const safe = safeAssetId(id)
  if (!safe) return false
  const full = path.join(ASSETS_DIR, safe)
  if (!full.startsWith(ASSETS_DIR)) return false
  try {
    fs.unlinkSync(full)
    return true
  } catch {
    return false
  }
}

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export function mimeOf(id) {
  return MIME_BY_EXT[path.extname(id).toLowerCase()] || 'application/octet-stream'
}
