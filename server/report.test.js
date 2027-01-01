/**
 * 中獎名單報表：所有抽獎時間與得主，給 Excel、PDF（列印頁）與手機下載頁共用。
 * 內容要和中獎記錄頁、CSV 匯出一致：顯示現在的姓名與獎項名稱、輪次寫成看得懂的、作廢的另外列。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildReport, landingHtml, reportFilename, reportHash, reportHtml, reportSheets } from './report.js'
import { readWorkbook, writeWorkbook } from './xlsx.js'
import { recordsToCsv } from '../src/lib/csv.ts'
import { currentRecords } from '../src/lib/recordView.ts'

const at = (h, m, s = 0) => new Date(2027, 0, 15, h, m, s).toISOString()
const person = (id, name, dept = '研發部') => ({ id, name, dept })
const win = (id, p, prizeId, prizeName, gift, round, time, extra = {}) => ({ id, person: p, prizeId, prizeName, gift, round, time, ...extra })

const DATA = {
  people: [person('001', '王小明'), person('002', '李小華', '市場部'), person('003', '陳大同'), person('004', '林志明')],
  prizes: [{ id: 'p1', name: '特等獎', gift: '汽車', total: 1, maxDraw: 1 }, { id: 'p2', name: '普獎（改名後）', gift: '禮券', total: 5, maxDraw: 5 }],
  records: [
    win('r2', person('002', '李小華', '市場部'), 'p2', '普獎', '禮券', 'round-a', at(19, 30, 5)),
    win('r1', person('001', '王小名'), 'p2', '普獎', '禮券', 'round-a', at(19, 30, 5)),
    win('r4', person('004', '林志明'), 'gone', '已刪除的獎', '雨傘', 'relay-1', at(20, 10), { relayId: 'x', relayTitle: '接力抽獎' }),
    win('r3', person('003', '陳大同'), 'p1', '特等獎', '汽車', 'round-b', at(20, 0)),
  ],
  voided: [{ ...win('v1', person('009', '離職的人'), 'p2', '普獎', '禮券', 'round-0', at(19, 0)), voidedAt: at(19, 5) }],
  settings: { copy: { title: '星耀之夜 · 好事發生' }, roster: { hasId: true, hasDept: true, zones: [] } },
}
const NOW = new Date(2027, 0, 15, 21, 0, 0)

test('名單照抽出的時間排，時間寫到秒；姓名與獎項名稱用現在的，獎品照當時抽到的', () => {
  const report = buildReport(DATA, NOW)
  assert.equal(report.title, '星耀之夜 · 好事發生')
  assert.equal(report.generatedText, '2027-01-15 21:00:00')
  assert.deepEqual(report.winners.map((w) => [w.no, w.timeText, w.prize, w.gift, w.name, w.dept, w.id, w.round, w.session]), [
    [1, '2027-01-15 19:30:05', '普獎（改名後）', '禮券', '李小華', '市場部', '002', '第 2 輪', '一般抽獎'],
    [2, '2027-01-15 19:30:05', '普獎（改名後）', '禮券', '王小明', '研發部', '001', '第 2 輪', '一般抽獎'],
    [3, '2027-01-15 20:00:00', '特等獎', '汽車', '陳大同', '研發部', '003', '第 3 輪', '一般抽獎'],
    [4, '2027-01-15 20:10:00', '已刪除的獎', '雨傘', '林志明', '研發部', '004', '接力第 1 位', '接力抽獎'],
  ])
  assert.deepEqual(report.voided.map((v) => [v.name, v.prize, v.round, v.timeText, v.voidedText]), [
    ['離職的人', '普獎（改名後）', '第 1 輪', '2027-01-15 19:00:00', '2027-01-15 19:05:00'],
  ])
})

test('依獎項整理：照獎項清單的順序，已刪除的獎項排最後，方便照著發獎', () => {
  const report = buildReport(DATA, NOW)
  assert.deepEqual(report.byPrize.map((g) => [g.prize, g.rows.map((w) => w.name)]), [
    ['特等獎', ['陳大同']],
    ['普獎（改名後）', ['李小華', '王小明']],
    ['已刪除的獎', ['林志明']],
  ])
})

test('內容和 CSV 匯出一致：同一份資料，兩邊的姓名、獎項、獎品、輪次、場次都一樣', () => {
  const view = { people: DATA.people, prizes: DATA.prizes }
  const csv = recordsToCsv(currentRecords(DATA.records, view), DATA.settings.roster, currentRecords(DATA.voided, view))
  const cells = (line) => line.slice(1, -1).split('","')
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n').slice(1).map(cells)
  const key = (name, prize, gift, round, session) => [name, prize, gift, round, session].join('|')
  const fromCsv = lines.map((c) => key(c[0], c[3], c[4], c[5], c[7])).sort()
  const report = buildReport(DATA, NOW)
  const fromReport = [...report.winners, ...report.voided].map((w) => key(w.name, w.prize, w.gift, w.round, w.session)).sort()
  assert.deepEqual(fromReport, fromCsv)
})

test('Excel：中獎名單、依獎項、已作廢三個工作表；名單沒有的欄位不輸出；工號保留開頭的 0', async () => {
  const sheets = await readWorkbook(await writeWorkbook(reportSheets(buildReport(DATA, NOW))))
  assert.deepEqual(sheets.map((s) => s.name), ['中獎名單', '依獎項', '已作廢'])
  const rows = sheets[0].rows
  assert.equal(rows[0][0], '星耀之夜 · 好事發生 中獎名單')
  const head = rows.findIndex((row) => row[0] === '序號')
  assert.deepEqual(rows[head], ['序號', '中獎時間', '獎項', '獎品', '姓名', '部門', '工號', '輪次', '場次'])
  assert.deepEqual(rows[head + 1], ['1', '2027-01-15 19:30:05', '普獎（改名後）', '禮券', '李小華', '市場部', '002', '第 2 輪', '一般抽獎'])
  assert.equal(rows.length, head + 5)

  const plain = { ...DATA, voided: [], settings: { ...DATA.settings, roster: { hasId: false, hasDept: false, zones: [] } } }
  const slim = await readWorkbook(await writeWorkbook(reportSheets(buildReport(plain, NOW))))
  assert.deepEqual(slim.map((s) => s.name), ['中獎名單', '依獎項'], '沒有作廢的記錄就沒有那一頁')
  assert.deepEqual(slim[0].rows.find((row) => row[0] === '序號'), ['序號', '中獎時間', '獎項', '獎品', '姓名', '輪次', '場次'])
})

test('Excel：開頭是 = 的姓名當成文字，不會變成公式', async () => {
  const evil = { ...DATA, people: [], records: [win('r1', person('=1+1', '=HYPERLINK("http://x","點我")'), 'p1', '特等獎', '+cmd', 'a', at(19, 0))], voided: [] }
  const buffer = await writeWorkbook(reportSheets(buildReport(evil, NOW)))
  const row = (await readWorkbook(buffer))[0].rows.find((r) => r[0] === '1')
  assert.deepEqual([row[3], row[4], row[6]], ['+cmd', '=HYPERLINK("http://x","點我")', '=1+1'])
})

test('列印頁（PDF 的來源）：內容都在，使用者輸入的文字一律跳脫，不會被當成 HTML', () => {
  const evil = {
    ...DATA,
    people: [],
    records: [win('r1', person('1', '<img src=x onerror=alert(1)>', '"><script>alert(2)</script>'), 'p1', '特等獎', '<b>車</b>', 'a', at(19, 0))],
    settings: { copy: { title: '</title><script>alert(3)</script>' }, roster: { hasId: true, hasDept: true, zones: [] } },
  }
  const html = reportHtml(buildReport(evil, NOW))
  assert.ok(!/<script|<img|<b>/i.test(html))
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(html.includes('&lt;b&gt;車&lt;/b&gt;'))

  const normal = reportHtml(buildReport(DATA, NOW))
  for (const text of ['星耀之夜 · 好事發生', '2027-01-15 19:30:05', '王小明', '普獎（改名後）', '已作廢', '離職的人', '共 4 位得主']) {
    assert.ok(normal.includes(text), text)
  }
})

test('列印頁的欄寬固定照比例分：每張表的欄寬數量和欄位一樣多、加起來是整張表的寬度，名單沒有工號部門時也一樣', () => {
  const tables = (html) => [...html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map(([, body]) => ({
    widths: [...body.matchAll(/<col style="width:([\d.]+)%">/g)].map((m) => Number(m[1])),
    headers: [...body.matchAll(/<th[ >]/g)].length,
  }))
  const check = (html, expectedHeaders) => {
    const found = tables(html)
    assert.deepEqual(found.map((t) => t.headers), expectedHeaders)
    for (const t of found) {
      assert.equal(t.widths.length, t.headers)
      assert.ok(Math.abs(t.widths.reduce((a, b) => a + b, 0) - 100) < 0.1)
      assert.ok(t.widths.every((w) => w > 3))
    }
  }
  check(reportHtml(buildReport(DATA, NOW)), [9, 10])
  const plain = { ...DATA, settings: { ...DATA.settings, roster: { hasId: false, hasDept: false, zones: [] } } }
  check(reportHtml(buildReport(plain, NOW)), [7, 8])
})

test('還沒有人中獎：報表照樣產生，寫明還沒有記錄', async () => {
  const empty = { ...DATA, records: [], voided: [] }
  const report = buildReport(empty, NOW)
  assert.deepEqual([report.winners.length, report.voided.length], [0, 0])
  assert.ok(reportHtml(report).includes('還沒有中獎記錄'))
  const sheets = await readWorkbook(await writeWorkbook(reportSheets(report)))
  assert.equal(sheets[0].name, '中獎名單')
})

test('手機下載頁：連結都帶著分享碼；不能產生 PDF 時（不是桌面版）改成提供線上名單', () => {
  const report = buildReport(DATA, NOW)
  const page = landingHtml(report, { key: 'abc123', pdf: true })
  assert.ok(page.includes('href="records.pdf?key=abc123"'))
  assert.ok(page.includes('href="records.xlsx?key=abc123"'))
  assert.ok(page.includes('href="print?key=abc123"'))
  assert.ok(page.includes('共 4 位得主'))
  const noPdf = landingHtml(report, { key: 'abc123', pdf: false })
  assert.ok(!noPdf.includes('records.pdf'))
  assert.ok(noPdf.includes('href="print?key=abc123"'))
  const local = landingHtml(report, { key: '', pdf: true })
  assert.ok(local.includes('href="records.pdf"'))
})

test('檔名帶產生時間；內容沒變時指紋不變（不必重新產生 PDF），多一筆記錄就變', () => {
  const report = buildReport(DATA, NOW)
  assert.equal(reportFilename(report, 'pdf'), '中獎名單_20270115_2100.pdf')
  const later = buildReport(DATA, new Date(2027, 0, 15, 22, 0, 0))
  assert.equal(reportHash(later), reportHash(report))
  const more = buildReport({ ...DATA, records: [...DATA.records, win('r9', person('002', '李小華'), 'p1', '特等獎', '汽車', 'z', at(21, 0))] }, NOW)
  assert.notEqual(reportHash(more), reportHash(report))
})

test('記錄裡的時間壞掉：不會整份報表出錯，時間留白', () => {
  const broken = { ...DATA, records: [win('r1', person('001', '王小明'), 'p1', '特等獎', '汽車', 'a', 'not-a-date')], voided: [] }
  const report = buildReport(broken, NOW)
  assert.equal(report.winners[0].timeText, '')
  assert.ok(reportHtml(report).includes('王小明'))
})

/* ---------------- 審查後補上的情境 ---------------- */

test('給手機下載的版本不含作廢的記錄（誰沒到、誰放棄只給這台電腦看）；輪次照樣把作廢的算進去', async () => {
  const shared = buildReport(DATA, NOW, { includeVoided: false })
  assert.deepEqual(shared.voided, [])
  assert.deepEqual(shared.winners.map((w) => w.round), ['第 2 輪', '第 2 輪', '第 3 輪', '接力第 1 位'], '和這台電腦看到的輪次一致')
  const html = reportHtml(shared)
  assert.ok(!html.includes('離職的人') && !html.includes('已作廢'))
  const sheets = await readWorkbook(await writeWorkbook(reportSheets(shared)))
  assert.deepEqual(sheets.map((s) => s.name), ['中獎名單', '依獎項'])
  assert.ok(!JSON.stringify(sheets).includes('離職的人'))
  assert.notEqual(reportHash(shared), reportHash(buildReport(DATA, NOW)), '兩個版本的檔案不能共用')
})

test('獎項清單調了順序：「依獎項」的排列變了，指紋也要變，不能沿用舊檔', () => {
  const swapped = { ...DATA, prizes: [...DATA.prizes].reverse() }
  assert.deepEqual(buildReport(swapped, NOW).byPrize.map((g) => g.prize), ['普獎（改名後）', '特等獎', '已刪除的獎'])
  assert.notEqual(reportHash(buildReport(swapped, NOW)), reportHash(buildReport(DATA, NOW)))
})
