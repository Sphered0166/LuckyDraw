/**
 * 快速匯入（Excel）與中獎名單下載的後端介面。都只給執行本程式的電腦使用。
 */

import type { SheetRows } from './quickImport'

export const QUICK_IMPORT_TEMPLATE_URL = '/api/quick-import/template'
export const REPORT_XLSX_URL = '/api/report/records.xlsx'
export const REPORT_PDF_URL = '/api/report/records.pdf'
export const QUICK_IMPORT_MAX_BYTES = 10 * 1024 * 1024

async function errorOf(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown }
    return typeof data?.error === 'string' && data.error ? data.error : fallback
  } catch {
    return fallback
  }
}

/** 把 Excel 檔交給本機服務讀成每個工作表的文字內容 */
export async function parseQuickImportFile(file: File): Promise<{ ok: true; sheets: SheetRows[] } | { ok: false; reason: string }> {
  if (file.size > QUICK_IMPORT_MAX_BYTES) return { ok: false, reason: '檔案太大（上限 10 MB），請確認選的是快速匯入的 Excel 檔' }
  try {
    const res = await fetch('/api/quick-import/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
    if (!res.ok) return { ok: false, reason: await errorOf(res, `檔案讀取失敗（${res.status}）`) }
    const data = (await res.json()) as { sheets?: unknown }
    if (!Array.isArray(data.sheets)) return { ok: false, reason: '檔案讀取失敗：本機服務的回應不完整' }
    return { ok: true, sheets: data.sheets as SheetRows[] }
  } catch {
    return { ok: false, reason: '連不上本機服務，檔案沒有讀取' }
  }
}

export type ReportShare = {
  enabled: boolean
  /** 能不能產生 PDF：只有桌面版可以 */
  pdf: boolean
  /** 服務有沒有開放給區域網路；只監聽本機時手機連不進來 */
  lanListening: boolean
  winners: number
  urls: { address: string; name: string; preferred: boolean; url: string }[]
  primaryUrl: string
}

export async function fetchReportShare(): Promise<ReportShare | null> {
  try {
    const res = await fetch('/api/report/share', { cache: 'no-store' })
    return res.ok ? ((await res.json()) as ReportShare) : null
  } catch {
    return null
  }
}

/** reset：換一組分享碼，先前的 QR Code 與連結全部失效 */
export async function updateReportShare(input: { enabled?: boolean; reset?: boolean }): Promise<ReportShare | null> {
  try {
    const res = await fetch('/api/report/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    return res.ok ? ((await res.json()) as ReportShare) : null
  } catch {
    return null
  }
}

/** 回應標頭裡的檔名（filename*=UTF-8''…）；沒有就用預設的 */
function filenameOf(res: Response, fallback: string): string {
  const match = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') ?? '')
  if (!match) return fallback
  try {
    return decodeURIComponent(match[1])
  } catch {
    return fallback
  }
}

/** 從本機服務下載檔案並存到這台電腦；失敗時回傳原因，不會存下一個壞掉的檔案 */
export async function downloadFile(url: string, fallbackName: string): Promise<{ ok: true; name: string } | { ok: false; reason: string }> {
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return { ok: false, reason: await errorOf(res, `下載失敗（${res.status}）`) }
    const name = filenameOf(res, fallbackName)
    const href = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = href
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
    return { ok: true, name }
  } catch {
    return { ok: false, reason: '連不上本機服務，沒有下載' }
  }
}
