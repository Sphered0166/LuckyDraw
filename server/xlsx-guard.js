/**
 * Excel 檔交給解析函式庫之前的檢查與重新打包。
 *
 * .xlsx 是 zip 壓縮檔，裡面是 XML。解析函式庫會照 XML 裡寫的儲存格位址配置表格、照 zip 解出全部內容，
 * 所以幾 KB 的檔案只要宣稱「資料在第三千萬列」，或壓縮後很小、解開有幾百 MB，就能把記憶體用光——
 * 那種錯誤接不住，整個程式（連同大螢幕）會直接關掉。這裡先用 Node 內建的 zlib 自己解開：
 *   1. 只留解析用得到的 XML，解壓縮時限制總大小（照實際解出來的量，不看檔頭宣稱的）
 *   2. 檢查每個 XML 裡列與儲存格的位址，範圍太大或寫法不尋常的直接拒絕
 *   3. 把檢查過的內容重新打包成乾淨的 zip，解析函式庫只會看到這一份
 * 重新打包是必要的：zip 的目錄和各檔案的檔頭可以寫得不一樣，只檢查不重包的話，兩邊可能讀到不同的內容。
 */

import zlib from 'node:zlib'

/** 使用者看得懂、可以直接顯示的錯誤 */
export class WorkbookError extends Error {}

export const GUARD_LIMITS = {
  /** zip 裡的檔案數（含用不到的圖片等） */
  maxEntries: 5000,
  /** 解析用得到的 XML 檔案數 */
  maxXmlFiles: 400,
  /** XML 解壓縮後的總大小 */
  maxUnzippedBytes: 48 * 1024 * 1024,
  /** 一個工作表用到的範圍（最後一列 × 最後一欄）。五萬列、八十欄以內都可以 */
  maxSheetCells: 4_000_000,
}

const NOT_XLSX = '這個檔案不是 Excel 檔（.xlsx），或檔案已經損壞'
const OLD_XLS = '這是舊版的 .xls 檔，請在 Excel 另存成 .xlsx 再匯入'
const UNSUPPORTED = '這個 Excel 檔的內容格式不支援，請用 Excel 開啟後另存一份再試'
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0])

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

/** 和解析函式庫用同一個條件挑檔案：只有 XML 與關聯檔 */
const isXmlEntry = (name) => name.endsWith('.xml') || name.endsWith('.xml.rels')

function findEnd(buffer) {
  const from = Math.max(0, buffer.length - 22 - 0xffff)
  for (let at = buffer.length - 22; at >= from; at--) {
    if (buffer.readUInt32LE(at) === EOCD) return at
  }
  return -1
}

function inflate(data, maxBytes) {
  try {
    return zlib.inflateRawSync(data, { maxOutputLength: maxBytes })
  } catch (error) {
    if (error?.code === 'ERR_BUFFER_TOO_LARGE') throw new WorkbookError('這個檔案解壓縮後太大，不像是名單或獎項的 Excel 檔')
    throw new WorkbookError(NOT_XLSX)
  }
}

/**
 * 讀 zip 的目錄。每個項目的 read(maxBytes) 解出內容，超過 maxBytes 就丟出 WorkbookError。
 * @param {Buffer} buffer
 */
export function readZipEntries(buffer, limits = {}) {
  const { maxEntries } = { ...GUARD_LIMITS, ...limits }
  if (!buffer?.length) throw new WorkbookError('這個檔案是空的')
  if (buffer.subarray(0, 4).equals(OLE_MAGIC)) throw new WorkbookError(OLD_XLS)
  const end = buffer.length >= 22 ? findEnd(buffer) : -1
  if (end < 0 || buffer.readUInt16LE(0) !== 0x4b50) throw new WorkbookError(NOT_XLSX)

  const count = buffer.readUInt16LE(end + 10)
  const size = buffer.readUInt32LE(end + 12)
  const start = buffer.readUInt32LE(end + 16)
  // 0xFFFF / 0xFFFFFFFF 代表 zip64（超過 4 GB 或六萬個檔案），名單用的活頁簿不會是這種
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || start + size > end) throw new WorkbookError(NOT_XLSX)
  if (count > maxEntries) throw new WorkbookError('這個檔案裡的內容太多，不像是名單或獎項的 Excel 檔')

  const entries = []
  let at = start
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== CENTRAL) throw new WorkbookError(NOT_XLSX)
    const flags = buffer.readUInt16LE(at + 8)
    const method = buffer.readUInt16LE(at + 10)
    const compressedSize = buffer.readUInt32LE(at + 20)
    const nameLength = buffer.readUInt16LE(at + 28)
    const next = at + 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32)
    const local = buffer.readUInt32LE(at + 42)
    if (next > end) throw new WorkbookError(NOT_XLSX)
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    if (flags & 1) throw new WorkbookError('這個 Excel 檔有密碼保護（已加密），請先在 Excel 取消密碼再匯入')
    entries.push({
      name,
      read(maxBytes) {
        if (local + 30 > start || buffer.readUInt32LE(local) !== LOCAL) throw new WorkbookError(NOT_XLSX)
        const from = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
        if (from + compressedSize > start) throw new WorkbookError(NOT_XLSX)
        const data = buffer.subarray(from, from + compressedSize)
        if (method === 8) return inflate(data, maxBytes)
        if (method !== 0) throw new WorkbookError(UNSUPPORTED)
        if (data.length > maxBytes) throw new WorkbookError('這個檔案解壓縮後太大，不像是名單或獎項的 Excel 檔')
        return data
      },
    })
    at = next
  }
  return entries
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data) {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * 打包成不壓縮的 zip（只在記憶體裡交給解析函式庫，不需要省空間）。
 * @param {{ name: string, data: Buffer }[]} files
 */
export function packZip(files) {
  const bodies = []
  const directory = []
  let offset = 0
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // 檔名是 UTF-8
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(CENTRAL, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    bodies.push(local, nameBytes, data)
    directory.push(central, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const cd = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(EOCD, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...bodies, cd, end])
}

/** <row …> 與 <c …> 的開頭標籤（可以帶命名空間前綴） */
const CELL_TAGS = /<(?:[A-Za-z_][\w.-]*:)?(row|c)(?=[\s/>])([^>]*)>/g
const ADDRESS_ATTR = /(?:^|\s)r\s*=\s*(?:"([^"]*)"|'([^']*)')/
const ROW_NUMBER = /^[1-9]\d{0,6}$/
const CELL_ADDRESS = /^([A-Z]{1,3})([1-9]\d{0,6})$/

const columnNumber = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)

/**
 * 一個 XML 用到的表格範圍。位址只接受 Excel 自己會寫的形式（列是數字、儲存格是大寫字母加數字）：
 * 解析函式庫看得懂、這裡卻看不懂的寫法（小寫、字元編碼）正是藏位址的方法，一律拒絕。
 */
function sheetExtent(xml) {
  let rows = 0
  let lastRow = 0
  let lastColumn = 1
  for (const [, tag, attrs] of xml.matchAll(CELL_TAGS)) {
    const found = ADDRESS_ATTR.exec(attrs)
    const address = found ? (found[1] ?? found[2]) : null
    if (tag === 'row') {
      rows += 1
      if (address === null) continue
      if (!ROW_NUMBER.test(address)) throw new WorkbookError(UNSUPPORTED)
      lastRow = Math.max(lastRow, Number(address))
    } else if (address !== null) {
      const parts = CELL_ADDRESS.exec(address)
      if (!parts) throw new WorkbookError(UNSUPPORTED)
      lastColumn = Math.max(lastColumn, columnNumber(parts[1]))
      lastRow = Math.max(lastRow, Number(parts[2]))
    }
  }
  return { lastRow: Math.max(lastRow, rows), lastColumn }
}

function checkXml(data, maxSheetCells) {
  // 只接受 UTF-8：用別的編碼寫的 XML，這裡的檢查會看不到裡面的位址
  if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff) || data.subarray(0, 64).includes(0)) {
    throw new WorkbookError(UNSUPPORTED)
  }
  const { lastRow, lastColumn } = sheetExtent(data.toString('utf8'))
  if (lastRow * lastColumn > maxSheetCells) {
    throw new WorkbookError(`有工作表的範圍太大（用到第 ${lastRow} 列、第 ${lastColumn} 欄）。請刪掉用不到的列與欄，或把名單拆成幾個工作表`)
  }
}

/**
 * 檢查活頁簿並重新打包。回傳的 Buffer 只含檢查過的 XML，可以安全地交給解析函式庫。
 * @param {Buffer} buffer
 * @returns {Buffer}
 */
export function sanitizeWorkbook(buffer, limits = {}) {
  const { maxXmlFiles, maxUnzippedBytes, maxSheetCells } = { ...GUARD_LIMITS, ...limits }
  const wanted = readZipEntries(buffer, limits).filter((entry) => isXmlEntry(entry.name))
  if (wanted.length > maxXmlFiles) throw new WorkbookError('這個檔案裡的內容太多（工作表或相關檔案太多），不像是名單或獎項的 Excel 檔')
  let budget = maxUnzippedBytes
  const files = wanted.map((entry) => {
    const data = entry.read(budget)
    budget -= data.length
    checkXml(data, maxSheetCells)
    return { name: entry.name, data }
  })
  return packZip(files)
}
