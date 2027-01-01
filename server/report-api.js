/**
 * 中獎名單下載的介面（/api/report/*）。
 *
 *   GET  share          這台電腦查分享狀態與手機要掃的網址
 *   POST share          這台電腦開關分享、換分享碼
 *   GET  page           下載頁（手機掃 QR Code 後看到的）
 *   GET  records.xlsx   Excel
 *   GET  records.pdf    PDF（只有桌面版能產生）
 *   GET  print          列印頁（PDF 的來源；手機也可以直接看）
 *
 * 後四個：這台電腦不需要分享碼；其他裝置要分享開著、網址帶著正確的分享碼（?key=）。
 * 不看手機遙控的配對碼：下載名單的人不需要、也不應該拿到遙控權。
 *
 * 兩個版本：這台電腦下載的含作廢的記錄；給其他裝置的不含——誰沒到場、誰放棄，只給這台電腦看
 * （和 /api/state 不把作廢清單給遙控裝置是同一個考量）。
 */

import { readAll, readMeta } from './store.js'
import { readBody, sendJson } from './http.js'
import { isLanListening, isLoopbackRequest, listLanOrigins } from './remote.js'
import { buildReport, landingHtml, refusedHtml, reportFilename, reportHash, reportHtml, reportSheets } from './report.js'
import { getReportShare, isShareKey, setReportShare } from './report-share.js'
import { writeWorkbook } from './xlsx.js'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** 同時等 PDF 的請求上限；超過的請對方稍後再試，不讓排隊無限變長 */
const PDF_WAIT_LIMIT = 20
/** 轉檔失敗後，同一份內容隔多久才再試：失敗多半不會馬上好，不能每個請求都再開一次視窗 */
const PDF_RETRY_AFTER_MS = 5000
/** 留著幾份產生好的檔案（兩個版本 × 最近兩次內容） */
const KEPT_FILES = 4

/** 回給對方看的錯誤；細節只寫在這台電腦的記錄裡 */
class ReportBusyError extends Error {}

/** @type {null | ((options: { shared: boolean }) => Promise<Buffer>)} 桌面版啟動時設定；用瀏覽器開的伺服器沒有 */
let pdfRenderer = null

/** 由桌面版提供「把列印頁轉成 PDF」的方法（electron/pdf.js） */
export function setPdfRenderer(render) {
  pdfRenderer = typeof render === 'function' ? render : null
  pdfFiles.clear()
  pdfFailure = null
}

/**
 * 內容沒變就用上一次產生的檔案：全場一起掃碼時不會每個人都重新產生一次。
 * key 是報表內容的指紋（兩個版本的指紋不同），所以不會把含作廢記錄的檔案給到手機。
 */
const xlsxFiles = new Map()
const pdfFiles = new Map()
/** 正在產生的 Excel：同一份內容同時進來的請求共用同一次產生 */
const xlsxBuilding = new Map()
let pdfQueue = Promise.resolve()
let pdfWaiting = 0
let pdfFailure = null

function keep(files, hash, buffer) {
  files.set(hash, buffer)
  while (files.size > KEPT_FILES) files.delete(files.keys().next().value)
  return buffer
}

/** 資料沒有變動（版本號相同）時不重讀檔案：名單很大時，每個請求都重讀會拖慢現場 */
let snapshot = null
function currentData() {
  const { rev } = readMeta()
  if (snapshot?.rev !== rev) snapshot = { rev, data: readAll() }
  return snapshot.data
}

const reportFor = (shared) => buildReport(currentData(), new Date(), { includeVoided: !shared })

function xlsxOf(report) {
  const hash = reportHash(report)
  if (xlsxFiles.has(hash)) return Promise.resolve(xlsxFiles.get(hash))
  if (!xlsxBuilding.has(hash)) {
    const building = writeWorkbook(reportSheets(report))
      .then((buffer) => keep(xlsxFiles, hash, buffer))
      .finally(() => xlsxBuilding.delete(hash))
    xlsxBuilding.set(hash, building)
  }
  return xlsxBuilding.get(hash)
}

/** 一次只排版一份：同時進來的請求排隊，排到時如果已經有一樣內容的檔案就直接用 */
function pdfOf(report, shared) {
  const hash = reportHash(report)
  if (pdfFiles.has(hash)) return Promise.resolve(pdfFiles.get(hash))
  if (pdfWaiting >= PDF_WAIT_LIMIT) return Promise.reject(new ReportBusyError('現在很多人同時在下載，請稍後再試一次'))
  const render = pdfRenderer
  pdfWaiting += 1
  const job = pdfQueue.then(async () => {
    if (pdfFiles.has(hash)) return pdfFiles.get(hash)
    if (pdfFailure?.hash === hash && Date.now() < pdfFailure.until) throw new ReportBusyError('PDF 暫時產生不出來，請稍後再試，或改下載 Excel')
    try {
      const buffer = await render({ shared })
      // 列印頁是轉檔當下才讀資料的：這段時間資料變了的話，這份 PDF 不一定是 hash 那一版，不留下來
      return reportHash(reportFor(shared)) === hash ? keep(pdfFiles, hash, buffer) : buffer
    } catch (error) {
      pdfFailure = { hash, until: Date.now() + PDF_RETRY_AFTER_MS }
      throw error
    }
  }).finally(() => { pdfWaiting -= 1 })
  pdfQueue = job.catch(() => {})
  return job
}

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  // 頁面沒有任何 script，也不載入外部資源
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  // 分享碼在網址裡，不能跟著 Referer 帶出去
  'Referrer-Policy': 'no-referrer',
}

function sendHtml(res, status, html) {
  const body = Buffer.from(html, 'utf8')
  res.writeHead(status, { ...HTML_HEADERS, 'Content-Length': body.length })
  res.end(body)
}

function sendFile(res, buffer, mime, filename) {
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': buffer.length,
    'Content-Disposition': `attachment; filename="winners.${filename.split('.').pop()}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  res.end(buffer)
}

function shareInfo(req) {
  const { enabled, key } = getReportShare()
  const urls = listLanOrigins(req).map(({ origin, ...item }) => ({ ...item, url: `${origin}/api/report/page?key=${key}` }))
  return {
    enabled,
    pdf: Boolean(pdfRenderer),
    lanListening: isLanListening(),
    winners: reportFor(true).winners.length,
    urls,
    primaryUrl: urls[0]?.url || '',
  }
}

async function handleShare(req, res) {
  if (!isLoopbackRequest(req)) {
    sendJson(res, 403, { error: '名單下載的分享只能在執行本程式的電腦上設定' })
    return
  }
  if (req.method === 'POST') {
    const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
    setReportShare(input)
  } else if (req.method !== 'GET') {
    sendJson(res, 405, { error: '不支援的操作' })
    return
  }
  sendJson(res, 200, shareInfo(req))
}

async function sendPdf(res, report, shared) {
  if (!pdfRenderer) {
    sendJson(res, 501, { error: '只有桌面版可以產生 PDF。請改用 Excel，或開啟名單頁後用瀏覽器的列印功能存成 PDF' })
    return
  }
  try {
    sendFile(res, await pdfOf(report, shared), 'application/pdf', reportFilename(report, 'pdf'))
  } catch (error) {
    if (error instanceof ReportBusyError) {
      sendJson(res, 503, { error: error.message })
      return
    }
    console.error('[report] 產生 PDF 失敗', error)
    sendJson(res, 500, { error: 'PDF 產生失敗，請再試一次，或改下載 Excel' })
  }
}

const DOWNLOADS = new Set(['/api/report/page', '/api/report/print', '/api/report/records.xlsx', '/api/report/records.pdf'])

async function handleDownload(req, res, url, pathname) {
  const local = isLoopbackRequest(req)
  const key = url.searchParams.get('key') || ''
  if (!local && !isShareKey(key)) {
    sendHtml(res, 403, refusedHtml())
    return
  }
  // 桌面版替手機轉 PDF 時是從本機載入列印頁的，用 scope=shared 指定要給手機的版本
  const shared = !local || url.searchParams.get('scope') === 'shared'
  const report = reportFor(shared)
  if (pathname === '/api/report/page') {
    sendHtml(res, 200, landingHtml(report, { key: local ? '' : key, pdf: Boolean(pdfRenderer) }))
  } else if (pathname === '/api/report/print') {
    sendHtml(res, 200, reportHtml(report))
  } else if (pathname === '/api/report/records.xlsx') {
    sendFile(res, await xlsxOf(report), XLSX_MIME, reportFilename(report, 'xlsx'))
  } else {
    await sendPdf(res, report, shared)
  }
}

/** 處理 /api/report/*；一律回傳 true（已回應） */
export async function handleReportApi(req, res, url, pathname) {
  try {
    if (pathname === '/api/report/share') await handleShare(req, res)
    else if (DOWNLOADS.has(pathname) && req.method === 'GET') await handleDownload(req, res, url, pathname)
    else sendJson(res, 404, { error: `未知介面 ${req.method} ${pathname}` })
  } catch (error) {
    // 這裡的回應會送到掃碼的手機：錯誤細節（可能含這台電腦的路徑）只留在本機的記錄
    console.error('[report] 請求處理失敗', error)
    if (res.headersSent) res.destroy()
    else sendJson(res, 500, { error: '名單暫時產生不出來，請稍後再試' })
  }
  return true
}
