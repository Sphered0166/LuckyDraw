/**
 * Excel 檔的讀寫：寫出去的活頁簿讀回來內容一樣；數字、日期讀成文字；
 * 不是 .xlsx、太大或工作表太多的檔案會被擋下並說明。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { WorkbookError, readWorkbook, writeWorkbook } from './xlsx.js'

test('寫出多個工作表再讀回來：名稱、順序與內容都一樣；中間的空白列保留（列號才對得上），結尾的不算', async () => {
  const buffer = await writeWorkbook([
    { name: '獎項', rows: [['獎項名稱', '獎品', '數量'], ['特等獎', '汽車', 1], [], ['普獎', '禮券', 20], [], []] },
    { name: '資深', rows: [['姓名', '工號'], ['王小明', { value: '0012', text: true }]] },
  ])
  assert.ok(Buffer.isBuffer(buffer))
  const sheets = await readWorkbook(buffer)
  assert.deepEqual(sheets, [
    { name: '獎項', rows: [['獎項名稱', '獎品', '數量'], ['特等獎', '汽車', '1'], [], ['普獎', '禮券', '20']] },
    { name: '資深', rows: [['姓名', '工號'], ['王小明', '0012']] },
  ])
})

test('讀進來的儲存格一律是文字：數字不帶小數尾巴，前後空白去掉，空格子是空字串', async () => {
  const buffer = await writeWorkbook([{ name: 'S', rows: [['a', null, '  b  '], [1001, 2.5, true]] }])
  assert.deepEqual((await readWorkbook(buffer))[0].rows, [['a', '', 'b'], ['1001', '2.5', 'TRUE']])
})

test('不是 Excel 檔、舊版 .xls 或空檔：說明原因，不會丟出看不懂的錯誤', async () => {
  await assert.rejects(readWorkbook(Buffer.from('姓名,部門\n王小明,研發')), (e) => e instanceof WorkbookError && /不是 Excel/.test(e.message))
  await assert.rejects(readWorkbook(Buffer.alloc(0)), (e) => e instanceof WorkbookError && /空的/.test(e.message))
  const xls = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)])
  await assert.rejects(readWorkbook(xls), (e) => e instanceof WorkbookError && /\.xlsx/.test(e.message))
})

test('超過上限的檔案擋下：工作表太多、資料列太多', async () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ name: `S${i}`, rows: [['x']] }))
  await assert.rejects(readWorkbook(await writeWorkbook(many), { maxSheets: 4 }), (e) => e instanceof WorkbookError && /工作表/.test(e.message))
  const long = [{ name: 'S', rows: Array.from({ length: 30 }, (_, i) => [`列${i}`]) }]
  await assert.rejects(readWorkbook(await writeWorkbook(long), { maxRows: 20 }), (e) => e instanceof WorkbookError && /列/.test(e.message))
})

test('太長的儲存格截短、太多的欄位不讀，不會把整份內容塞進記憶體', async () => {
  const buffer = await writeWorkbook([{ name: 'S', rows: [['長'.repeat(500), 'b', 'c', 'd']] }])
  const [sheet] = await readWorkbook(buffer, { maxCellLength: 10, maxColumns: 2 })
  assert.deepEqual(sheet.rows, [['長'.repeat(10), 'b']])
})
