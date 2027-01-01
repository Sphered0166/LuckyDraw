/**
 * Excel（.xlsx）檔的讀寫。只在執行本程式的電腦上使用：快速匯入的範本與上傳的設定檔、中獎名單的匯出。
 * 解析交給 read-excel-file / write-excel-file；這裡把內容收斂成「工作表名稱 + 一列一列的文字」，
 * 並設上限，選錯檔案（例如一份很大的報表）時不會把整份塞進記憶體。
 * 讀檔前先經過 xlsx-guard.js：擋下會把記憶體用光的檔案，解析函式庫只會看到檢查過、重新打包的內容。
 */

import readExcelFile from 'read-excel-file/node'
import writeExcelFile from 'write-excel-file/node'
import { sanitizeWorkbook, WorkbookError } from './xlsx-guard.js'

export { WorkbookError }

export const WORKBOOK_LIMITS = { maxSheets: 60, maxRows: 50000, maxColumns: 30, maxCellLength: 200 }

const INPUT_ERRORS = {
  XLS_FILE_NOT_SUPPORTED: '這是舊版的 .xls 檔，請在 Excel 另存成 .xlsx 再匯入',
  FILE_NOT_SUPPORTED: '這個檔案不是 Excel 檔（.xlsx）',
  INVALID_ZIP: '這個檔案不是 Excel 檔（.xlsx），或檔案已經損壞',
  NO_DATA: '這個檔案是空的',
  INPUT_TYPE_NOT_SUPPORTED: '這個檔案不是 Excel 檔（.xlsx）',
}

function cellText(value, maxLength) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString()
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value).trim().slice(0, maxLength)
}

/**
 * 讀出每個工作表的內容。儲存格一律轉成文字（工號 1001 不會變成數字）。
 * 中間整列空白的保留成空陣列，列號才和 Excel 裡看到的一致；結尾的空白列去掉。
 * @param {Buffer} buffer
 * @returns {Promise<{ name: string, rows: string[][] }[]>}
 */
export async function readWorkbook(buffer, limits = {}) {
  const { maxSheets, maxRows, maxColumns, maxCellLength } = { ...WORKBOOK_LIMITS, ...limits }
  if (!buffer?.length) throw new WorkbookError(INPUT_ERRORS.NO_DATA)
  const clean = sanitizeWorkbook(buffer, limits)
  let sheets
  try {
    sheets = await readExcelFile(clean)
  } catch (error) {
    const known = INPUT_ERRORS[error?.code]
    if (known) throw new WorkbookError(known)
    if (error?.name === 'InvalidInputError' || error?.name === 'InvalidSpreadsheetError') {
      throw new WorkbookError('這個 Excel 檔的內容讀不出來，請用 Excel 開啟後另存一份再試')
    }
    throw error
  }
  if (sheets.length > maxSheets) throw new WorkbookError(`工作表太多（${sheets.length} 個），最多 ${maxSheets} 個`)
  let total = 0
  return sheets.map(({ sheet, data }) => {
    const rows = []
    for (const row of data) {
      const cells = row.slice(0, maxColumns).map((value) => cellText(value, maxCellLength))
      while (cells.length && !cells[cells.length - 1]) cells.pop()
      rows.push(cells)
    }
    while (rows.length && !rows[rows.length - 1].length) rows.pop()
    total += rows.length
    if (total > maxRows) throw new WorkbookError(`資料太多，最多 ${maxRows} 列`)
    return { name: String(sheet), rows }
  })
}

const HEADER_STYLE = { fontWeight: 'bold', backgroundColor: '#EDE7F6' }

/** 儲存格：字串、數字，或 { value, text?（當成文字，保留開頭的 0）, header?, bold?, wrap?, span? } */
function toCell(cell) {
  if (cell === null || cell === undefined || cell === '') return null
  if (typeof cell !== 'object') return { value: cell, ...(typeof cell === 'string' ? { type: String } : {}) }
  const { value, text, header, bold, wrap, span, color } = cell
  return {
    value: text ? String(value) : value,
    ...(text || typeof value === 'string' ? { type: String } : {}),
    ...(text ? { format: '@' } : {}),
    ...(header ? HEADER_STYLE : {}),
    ...(bold ? { fontWeight: 'bold' } : {}),
    ...(wrap ? { wrap: true, alignVertical: 'top' } : {}),
    ...(span ? { columnSpan: span } : {}),
    ...(color ? { textColor: color } : {}),
  }
}

/**
 * 產生活頁簿。
 * @param {{ name: string, rows: unknown[][], widths?: number[], frozenRows?: number }[]} sheets
 * @returns {Promise<Buffer>}
 */
export async function writeWorkbook(sheets) {
  const spec = sheets.map(({ name, rows, widths, frozenRows }) => {
    const columns = Math.max(1, ...rows.map((row) => row.length), widths?.length ?? 0)
    return {
      sheet: name,
      // 每一列補到一樣寬；完全空白的列也要留著，版面才對得上
      data: rows.map((row) => Array.from({ length: columns }, (_, i) => toCell(row[i]))),
      ...(widths ? { columns: Array.from({ length: columns }, (_, i) => (widths[i] ? { width: widths[i] } : {})) } : {}),
      ...(frozenRows ? { stickyRowsCount: frozenRows } : {}),
    }
  })
  return writeExcelFile(spec, { fontFamily: 'Microsoft JhengHei', fontSize: 11 }).toBuffer()
}
