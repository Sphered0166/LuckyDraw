/**
 * 快速匯入的介面（/api/quick-import/*），只給執行本程式的電腦：
 *   GET  template   下載 Excel 範本
 *   POST parse      上傳填好的 Excel，回傳每個工作表的內容（文字）
 * 這裡只負責把 Excel 讀成文字；怎麼變成獎項與名單由頁面決定（src/lib/quickImport.ts），確認後才存檔。
 */

import { readBody, sendJson } from './http.js'
import { buildTemplate, TEMPLATE_FILENAME } from './quick-import.js'
import { readWorkbook, WorkbookError } from './xlsx.js'

/** 兩萬人的名單大約 1 MB；留十倍空間，選錯檔案（例如影片）時直接擋下 */
export const QUICK_IMPORT_FILE_LIMIT = 10 * 1024 * 1024
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** 處理 /api/quick-import/*；回傳 true 代表已回應 */
export async function handleQuickImportApi(req, res, pathname, auth) {
  if (!auth.local) {
    sendJson(res, 403, { error: '快速匯入只能在執行本程式的電腦上進行' })
    return true
  }
  if (pathname === '/api/quick-import/template' && req.method === 'GET') {
    const buffer = await buildTemplate()
    res.writeHead(200, {
      'Content-Type': XLSX_MIME,
      'Content-Length': buffer.length,
      'Content-Disposition': `attachment; filename="quick-import-template.xlsx"; filename*=UTF-8''${encodeURIComponent(TEMPLATE_FILENAME)}`,
      'Cache-Control': 'no-store',
    })
    res.end(buffer)
    return true
  }
  if (pathname === '/api/quick-import/parse' && req.method === 'POST') {
    const declared = Number(req.headers['content-length'])
    if (declared > QUICK_IMPORT_FILE_LIMIT) {
      sendJson(res, 413, { error: '檔案太大（上限 10 MB），請確認選的是快速匯入的 Excel 檔' })
      return true
    }
    let buffer
    try {
      buffer = await readBody(req, QUICK_IMPORT_FILE_LIMIT)
    } catch {
      sendJson(res, 413, { error: '檔案太大（上限 10 MB），請確認選的是快速匯入的 Excel 檔' })
      return true
    }
    try {
      sendJson(res, 200, { sheets: await readWorkbook(buffer) })
    } catch (error) {
      if (!(error instanceof WorkbookError)) throw error
      sendJson(res, 400, { error: error.message })
    }
    return true
  }
  return false
}
