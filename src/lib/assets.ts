import { deleteAssetFile, apiAssetUrl, isApiReady, uploadAssetFile } from './api'

/**
 * 資源存取（背景圖 / 背景音樂）
 *
 * 雙通道：
 * - 有後端時 → 原檔案落到 data/assets/，跨機器、跨瀏覽器都能用
 * - 無後端時 → 退回 IndexedDB，瀏覽器本地可用
 *
 * 之所以優先走檔案：年會現場常常是「一台筆記本當管理端、一台投影機跑大螢幕」，
 * 資源放在瀏覽器 IndexedDB 裡另一個視窗是讀不到的。
 */

const DB_NAME = 'lucky-night-assets'
const STORE = 'files'
const VERSION = 1

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('目前瀏覽器不支援 IndexedDB'))
      return
    }
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 開啟失敗'))
  })
  return dbPromise
}

async function idb<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode)
    const req = fn(transaction.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 操作失敗'))
  })
}

/* ------------------------------------------------------------------ */
/* 統一對外介面                                                        */
/* ------------------------------------------------------------------ */

export type SavedAsset = { id: string; size: number }

/** 儲存一個檔案，返回可持久化的 assetId */
export async function saveAsset(file: File): Promise<SavedAsset | null> {
  if (isApiReady()) {
    const uploaded = await uploadAssetFile(file)
    return uploaded ? { id: uploaded.id, size: uploaded.size } : null
  }
  try {
    const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    await idb('readwrite', (s) => s.put(file, id) as IDBRequest<IDBValidKey>)
    return { id, size: file.size }
  } catch {
    return null
  }
}

/** 本模式下 objectURL 快取，避免重複讀 IndexedDB 造成記憶體洩漏 */
const localUrlCache = new Map<string, string>()

export async function resolveAssetUrl(id: string | null): Promise<string | null> {
  if (!id) return null

  if (isApiReady()) return apiAssetUrl(id)

  const cached = localUrlCache.get(id)
  if (cached) return cached

  try {
    const blob = await idb<Blob | undefined>('readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>)
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    localUrlCache.set(id, url)
    return url
  } catch {
    return null
  }
}

export async function removeAsset(id: string | null): Promise<void> {
  if (!id) return
  if (isApiReady()) {
    await deleteAssetFile(id)
    return
  }
  const cached = localUrlCache.get(id)
  if (cached) {
    URL.revokeObjectURL(cached)
    localUrlCache.delete(id)
  }
  try {
    await idb('readwrite', (s) => s.delete(id) as IDBRequest<undefined>)
  } catch {
    /* 不存在時忽略 */
  }
}

export function humanSize(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
