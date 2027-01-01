/**
 * Excel 檔交給解析函式庫之前的檢查：.xlsx 是 zip 壓縮檔，幾 KB 的檔案可以宣稱有三千萬列、
 * 或解壓縮後有幾百 MB，直接解析會把整個程式的記憶體用光（連大螢幕一起關掉）。
 * 這裡確認這類檔案會被擋下並說明原因，正常的檔案不受影響。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import zlib from 'node:zlib'
import { packZip, readZipEntries, sanitizeWorkbook } from './xlsx-guard.js'
import { WorkbookError, readWorkbook, writeWorkbook } from './xlsx.js'

const valid = await writeWorkbook([{ name: '名單', rows: [['姓名', '工號'], ['王小明', { value: '0012', text: true }]] }])
const SHEET = 'xl/worksheets/sheet1.xml'
const sheetXml = (body) => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`
/** 把正常活頁簿的第一個工作表換成指定內容 */
const withSheet = (xml) => packZip(readZipEntries(valid).map((e) => (e.name === SHEET ? { name: e.name, data: Buffer.from(xml) } : { name: e.name, data: e.read(1 << 20) })))
const refused = (pattern) => (e) => e instanceof WorkbookError && pattern.test(e.message)

/** 手工組一個 zip：可以指定壓縮方式，也可以讓檔頭宣稱的大小和實際不符 */
function rawZip(files) {
  const locals = []
  const central = []
  let offset = 0
  for (const { name, data, method = 0, declared } of files) {
    const nameBytes = Buffer.from(name)
    const size = declared ?? (method === 8 ? zlib.inflateRawSync(data).length : data.length)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(nameBytes.length, 26)
    const head = Buffer.alloc(46)
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(method, 10)
    head.writeUInt32LE(data.length, 20); head.writeUInt32LE(size, 24); head.writeUInt16LE(nameBytes.length, 28); head.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, data)
    central.push(head, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

test('正常的活頁簿：檢查後內容不變，重新打包的檔案一樣讀得出來', async () => {
  const clean = sanitizeWorkbook(valid)
  assert.ok(Buffer.isBuffer(clean))
  assert.deepEqual(await readWorkbook(valid), [{ name: '名單', rows: [['姓名', '工號'], ['王小明', '0012']] }])
  // 自己打包再讀回來（測試用的工具本身要可靠）
  assert.deepEqual(await readWorkbook(withSheet(readZipEntries(valid).find((e) => e.name === SHEET).read(1 << 20).toString('utf8'))), [{ name: '名單', rows: [['姓名', '工號'], ['王小明', '0012']] }])
})

test('只有一格資料卻宣稱在第三千萬列、或第幾億欄：擋下，不會去配置那麼大的表格', async () => {
  const started = Date.now()
  await assert.rejects(readWorkbook(withSheet(sheetXml('<row r="30000000"><c r="A30000000"><v>1</v></c></row>'))), refused(/範圍太大|格式不支援/))
  await assert.rejects(readWorkbook(withSheet(sheetXml('<row r="900000"><c r="T900000"><v>1</v></c></row>'))), refused(/範圍太大（用到第 900000 列、第 20 欄）/))
  await assert.rejects(readWorkbook(withSheet(sheetXml('<row r="1"><c r="ZZZZZZ1"><v>1</v></c></row>'))), refused(/格式不支援|範圍太大/))
  await assert.rejects(readWorkbook(withSheet(sheetXml('<row r="1"><c r="XFD1"><v>1</v></c></row><row r="60000"><c r="A60000"><v>1</v></c></row>'))), refused(/範圍太大/))
  assert.ok(Date.now() - started < 3000, '應該馬上擋下')
})

test('用不尋常的寫法藏位址（小寫、字元編碼、單引號、帶前綴）：一樣擋下', async () => {
  for (const body of [
    '<row r="1"><c r="zzzzzz1"><v>1</v></c></row>',
    '<row r="1"><c r="&#90;ZZZZZ1"><v>1</v></c></row>',
    "<row r='30000000'><c r='A30000000'><v>1</v></c></row>",
    '<x:row r="30000000"><x:c r="A30000000"><x:v>1</x:v></x:c></x:row>',
    '<row  r = "30000000" ><c\n r="A30000000"><v>1</v></c></row>',
  ]) {
    await assert.rejects(readWorkbook(withSheet(sheetXml(body))), refused(/範圍太大|格式不支援/), body)
  }
})

test('解壓縮後非常大的檔案（壓縮炸彈）：依實際解出來的大小擋下，檔頭宣稱得再小也一樣', async () => {
  const entries = readZipEntries(valid).map((e) => ({ name: e.name, data: e.read(1 << 20) }))
  const big = zlib.deflateRawSync(Buffer.alloc(8 * 1024 * 1024, 0x20))
  assert.ok(big.length < 64 * 1024, '壓縮後很小')
  const honest = rawZip([...entries, { name: 'xl/big.xml', data: big, method: 8 }])
  const lying = rawZip([...entries, { name: 'xl/big.xml', data: big, method: 8, declared: 10 }])
  for (const file of [honest, lying]) {
    assert.throws(() => sanitizeWorkbook(file, { maxUnzippedBytes: 1024 * 1024 }), refused(/解壓縮後太大/))
    await assert.rejects(readWorkbook(file, { maxUnzippedBytes: 1024 * 1024 }), refused(/解壓縮後太大/))
  }
  // 不是 XML 的大檔案（圖片等）用不到：不解壓縮，也不會交給解析函式庫
  const media = rawZip([...entries, { name: 'xl/media/image1.png', data: big, method: 8 }])
  const names = readZipEntries(sanitizeWorkbook(media, { maxUnzippedBytes: 1024 * 1024 })).map((e) => e.name)
  assert.ok(!names.includes('xl/media/image1.png'))
  assert.deepEqual((await readWorkbook(media, { maxUnzippedBytes: 1024 * 1024 }))[0].rows[1], ['王小明', '0012'])
})

test('不是 zip、加密、分割或格式不合的壓縮檔：說明原因，不交給解析函式庫', () => {
  assert.throws(() => sanitizeWorkbook(Buffer.from('姓名,部門\n王小明,研發部')), refused(/不是 Excel/))
  assert.throws(() => sanitizeWorkbook(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)])), refused(/\.xls.*另存/))
  assert.throws(() => sanitizeWorkbook(valid.subarray(0, valid.length - 30)), refused(/不是 Excel|損壞/))
  const encrypted = Buffer.from(valid)
  const firstCentral = encrypted.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  encrypted.writeUInt16LE(encrypted.readUInt16LE(firstCentral + 8) | 1, firstCentral + 8)
  assert.throws(() => sanitizeWorkbook(encrypted), refused(/密碼|加密/))
  const many = rawZip(Array.from({ length: 30 }, (_, i) => ({ name: `xl/f${i}.xml`, data: Buffer.from('<a/>') })))
  assert.throws(() => sanitizeWorkbook(many, { maxXmlFiles: 20 }), refused(/檔案太多|內容太多/))
  const utf16 = rawZip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from('\ufeff<worksheet/>', 'utf16le') }])
  assert.throws(() => sanitizeWorkbook(utf16), refused(/格式不支援/))
})
