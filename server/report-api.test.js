/**
 * 中獎名單下載與快速匯入的介面：誰能用、分享碼的開關，以及下載回來的內容。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-report-'))
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { startServer } = await import('./index.js')
const { setPdfRenderer } = await import('./api.js')
const { getRemoteState } = await import('./remote.js')
const { readWorkbook } = await import('./xlsx.js')

let server
let port
before(async () => {
  ({ server, port } = await startServer({ port: 0, host: '127.0.0.1' }))
  // 測試只監聽本機；帶 x-test-ip 的連線假裝來自區域網路
  server.prependListener('request', (req) => {
    const ip = req.headers['x-test-ip']
    if (ip) Object.defineProperty(req.socket, 'remoteAddress', { value: ip, configurable: true })
  })
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

const PHONE = { 'x-test-ip': '192.168.1.23', 'user-agent': 'Mozilla/5.0 (iPhone)' }

function call(method, target, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers, agent: false }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const buffer = Buffer.concat(chunks)
        resolve({ status: res.statusCode, headers: res.headers, buffer, text: buffer.toString('utf8') })
      })
    })
    req.on('error', reject)
    req.end(body)
  })
}
const json = (res) => JSON.parse(res.text)
const share = async (input) => json(await call('POST', '/api/report/share', { body: JSON.stringify(input) }))
const keyOf = (info) => new URL(info.urls[0]?.url ?? `http://x/?key=${info.key}`).searchParams.get('key')

const person = (id, name) => ({ id, name, dept: '研發部' })
const RECORDS = [
  { id: 'r1', person: person('T001', '王小明'), prizeId: 'p4', prizeName: '三等獎', gift: '新年心意禮盒', round: 'a', time: new Date(2027, 0, 15, 19, 30, 5).toISOString() },
  { id: 'r2', person: person('T002', '李小華'), prizeId: 'p1', prizeName: '特等獎', gift: '年度驚喜大獎', round: 'b', time: new Date(2027, 0, 15, 20, 0, 0).toISOString() },
]

test('預設沒有開放分享：這台電腦可以直接下載，其他裝置一律拒絕（有遙控配對碼也一樣）', async () => {
  await call('PATCH', '/api/state', { body: JSON.stringify({ records: RECORDS }) })
  const info = json(await call('GET', '/api/report/share'))
  assert.equal(info.enabled, false)
  assert.equal(info.winners, 2)
  assert.equal(info.pdf, false)

  const own = await call('GET', '/api/report/records.xlsx')
  assert.equal(own.status, 200)
  assert.match(own.headers['content-disposition'], /attachment; filename="winners\.xlsx"; filename\*=UTF-8''%E4%B8%AD%E7%8D%8E/)

  const token = getRemoteState().token
  for (const target of ['page', 'print', 'records.xlsx', 'records.pdf']) {
    for (const query of ['', '?key=', '?key=0000', `?token=${token}`, `?key=${token}`]) {
      const res = await call('GET', `/api/report/${target}${query}`, { headers: PHONE })
      assert.equal(res.status, 403, `${target}${query}`)
      assert.ok(!res.text.includes('王小明'))
    }
  }
})

test('分享的開關與分享碼只有這台電腦能看、能改', async () => {
  assert.equal((await call('GET', '/api/report/share', { headers: PHONE })).status, 403)
  assert.equal((await call('POST', '/api/report/share', { headers: PHONE, body: '{"enabled":true}' })).status, 403)
  const paired = { ...PHONE, 'x-remote-token': getRemoteState().token }
  assert.equal((await call('POST', '/api/report/share', { headers: paired, body: '{"enabled":true}' })).status, 403)
  assert.equal(json(await call('GET', '/api/report/share')).enabled, false)
})

test('開放分享後：帶著分享碼的手機可以看下載頁、下載 Excel；內容是目前的名單', async () => {
  const info = await share({ enabled: true })
  assert.equal(info.enabled, true)
  for (const item of info.urls) assert.match(item.url, /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/api\/report\/page\?key=[0-9a-f]{32}$/)
  const { getReportShare } = await import('./report-share.js')
  const key = getReportShare().key

  const page = await call('GET', `/api/report/page?key=${key}`, { headers: PHONE })
  assert.equal(page.status, 200)
  assert.ok(page.text.includes(`href="records.xlsx?key=${key}"`))
  assert.ok(page.text.includes('共 2 位得主'))
  assert.ok(!page.text.includes('records.pdf'), '不是桌面版：沒有 PDF')
  assert.match(page.headers['content-security-policy'], /default-src 'none'/)
  assert.equal(page.headers['referrer-policy'], 'no-referrer')
  assert.equal(page.headers['cache-control'], 'no-store')

  const xlsx = await call('GET', `/api/report/records.xlsx?key=${key}`, { headers: PHONE })
  assert.equal(xlsx.status, 200)
  const sheets = await readWorkbook(xlsx.buffer)
  const rows = sheets[0].rows
  const head = rows.findIndex((row) => row[0] === '序號')
  assert.deepEqual(rows.slice(head + 1).map((row) => [row[1], row[2], row[4], row[6]]), [
    ['2027-01-15 19:30:05', '三等獎', '王小明', 'T001'],
    ['2027-01-15 20:00:00', '特等獎', '李小華', 'T002'],
  ])

  const print = await call('GET', `/api/report/print?key=${key}`, { headers: PHONE })
  assert.equal(print.status, 200)
  assert.ok(print.text.includes('李小華'))

  // 再抽出一位：不用按任何按鈕，下一次下載就有
  const more = { id: 'r3', person: person('T003', '陳大同'), prizeId: 'p2', prizeName: '一等獎', gift: '高階平板電腦', round: 'c', time: new Date(2027, 0, 15, 20, 30, 0).toISOString() }
  await call('PATCH', '/api/state', { body: JSON.stringify({ appendRecords: [more] }) })
  const again = await readWorkbook((await call('GET', `/api/report/records.xlsx?key=${key}`, { headers: PHONE })).buffer)
  assert.ok(again[0].rows.some((row) => row[4] === '陳大同'))
})

test('分享碼只能下載名單：拿它讀不到名單以外的資料，也不能遙控', async () => {
  const { getReportShare } = await import('./report-share.js')
  const key = getReportShare().key
  for (const [method, target] of [['GET', '/api/state'], ['GET', '/api/remote/info'], ['PATCH', '/api/state'], ['POST', '/api/relay'], ['GET', '/api/quick-import/template']]) {
    for (const query of [`?key=${key}`, `?token=${key}`]) {
      const res = await call(method, target + query, { headers: { ...PHONE, 'x-remote-token': key }, body: method === 'GET' ? undefined : '{}' })
      assert.equal(res.status, 401, `${method} ${target}${query}`)
    }
  }
  assert.equal((await call('POST', `/api/report/records.xlsx?key=${key}`, { headers: PHONE, body: '{}' })).status, 404)
})

test('關閉分享或換一組分享碼：先前的連結立刻失效', async () => {
  const { getReportShare } = await import('./report-share.js')
  const old = getReportShare().key
  await share({ reset: true })
  const fresh = getReportShare().key
  assert.notEqual(fresh, old)
  assert.equal((await call('GET', `/api/report/page?key=${old}`, { headers: PHONE })).status, 403)
  assert.equal((await call('GET', `/api/report/page?key=${fresh}`, { headers: PHONE })).status, 200)
  await share({ enabled: false })
  const closed = await call('GET', `/api/report/page?key=${fresh}`, { headers: PHONE })
  assert.equal(closed.status, 403)
  assert.ok(closed.text.includes('不能用了'))
  // 關閉時分享碼就作廢：之後再開啟，手機裡存著的舊連結也不會復活
  await share({ enabled: true })
  assert.notEqual(getReportShare().key, fresh)
  assert.equal((await call('GET', `/api/report/page?key=${fresh}`, { headers: PHONE })).status, 403)
  await share({ enabled: false })
})

test('作廢的記錄只出現在這台電腦下載的檔案；手機下載的 Excel、線上名單與 PDF 來源都沒有', async () => {
  const gone = { id: 'v1', person: person('T900', '沒到場的人'), prizeId: 'p4', prizeName: '三等獎', gift: '新年心意禮盒', round: 'v', time: new Date(2027, 0, 15, 19, 0, 0).toISOString(), voidedAt: new Date(2027, 0, 15, 19, 5, 0).toISOString() }
  await call('PATCH', '/api/state', { body: JSON.stringify({ voided: [gone] }) })
  const { getReportShare } = await import('./report-share.js')
  await share({ enabled: true })
  const key = getReportShare().key
  try {
    const own = await readWorkbook((await call('GET', '/api/report/records.xlsx')).buffer)
    assert.deepEqual(own.map((s) => s.name), ['中獎名單', '依獎項', '已作廢'])
    assert.ok((await call('GET', '/api/report/print')).text.includes('沒到場的人'))

    const phone = await readWorkbook((await call('GET', `/api/report/records.xlsx?key=${key}`, { headers: PHONE })).buffer)
    assert.deepEqual(phone.map((s) => s.name), ['中獎名單', '依獎項'])
    assert.ok(!JSON.stringify(phone).includes('沒到場的人'))
    const print = await call('GET', `/api/report/print?key=${key}`, { headers: PHONE })
    assert.ok(!print.text.includes('沒到場的人') && !print.text.includes('已作廢'))
    assert.ok(!(await call('GET', `/api/report/page?key=${key}`, { headers: PHONE })).text.includes('已作廢'))
    // 桌面版替手機轉 PDF 時載入的頁面（本機連線、scope=shared）也沒有
    assert.ok(!(await call('GET', '/api/report/print?scope=shared')).text.includes('沒到場的人'))

    // 這台電腦下載過（含作廢）之後，手機拿到的仍是不含作廢的那一份，兩份不會混用
    const again = await readWorkbook((await call('GET', `/api/report/records.xlsx?key=${key}`, { headers: PHONE })).buffer)
    assert.deepEqual(again.map((s) => s.name), ['中獎名單', '依獎項'])
  } finally {
    await share({ enabled: false })
    await call('PATCH', '/api/state', { body: JSON.stringify({ voided: [] }) })
  }
})

test('PDF 轉檔失敗：短時間內不會每個請求都再試一次；太多人同時等的時候請他們稍後再試', async () => {
  const { getReportShare } = await import('./report-share.js')
  await share({ enabled: true })
  const key = getReportShare().key
  const target = `/api/report/records.pdf?key=${key}`
  let renders = 0
  let release
  try {
    setPdfRenderer(async () => { renders += 1; throw new Error('render crashed at C:\\Users\\someone') })
    for (let i = 0; i < 4; i++) {
      const res = await call('GET', target, { headers: PHONE })
      assert.ok(res.status === 500 || res.status === 503)
      assert.ok(!res.text.includes('someone'), '錯誤細節不給手機看')
    }
    assert.equal(renders, 1, '失敗後的幾秒內不再重試')

    // 換一份內容（多一筆記錄）就會重新轉；這次讓轉檔卡住，看排隊的上限
    const more = { id: 'r8', person: person('T008', '排隊測試'), prizeId: 'p3', prizeName: '二等獎', gift: '無線降噪耳機', round: 'q', time: new Date(2027, 0, 15, 21, 30, 0).toISOString() }
    await call('PATCH', '/api/state', { body: JSON.stringify({ appendRecords: [more] }) })
    renders = 0
    setPdfRenderer(() => { renders += 1; return new Promise((resolve) => { release = () => resolve(Buffer.from('%PDF-1.4 ok')) }) })
    const waiting = Array.from({ length: 40 }, () => call('GET', target, { headers: PHONE }))
    await new Promise((resolve) => setTimeout(resolve, 150))
    release()
    const results = await Promise.all(waiting)
    const busy = results.filter((res) => res.status === 503)
    const ok = results.filter((res) => res.status === 200)
    assert.ok(busy.length > 0, '超過上限的請求被請回')
    assert.ok(ok.length > 0 && ok.length + busy.length === 40)
    assert.ok(ok.every((res) => res.text === '%PDF-1.4 ok'))
    assert.equal(renders, 1)
    assert.match(JSON.parse(busy[0].text).error, /稍後/)
  } finally {
    release?.()
    setPdfRenderer(null)
    await share({ enabled: false })
  }
})

test('轉 PDF 時告訴桌面版要哪一個版本：手機要的是不含作廢記錄的', async () => {
  const { getReportShare } = await import('./report-share.js')
  await share({ enabled: true })
  const key = getReportShare().key
  const asked = []
  setPdfRenderer(async (options) => { asked.push(options); return Buffer.from('%PDF-1.4') })
  // 有作廢的記錄時兩個版本內容不同，要各轉一份；沒有的話內容一樣，共用同一份即可
  const gone = { id: 'v2', person: person('T901', '放棄的人'), prizeId: 'p4', prizeName: '三等獎', gift: '新年心意禮盒', round: 'w', time: new Date(2027, 0, 15, 19, 1, 0).toISOString(), voidedAt: new Date(2027, 0, 15, 19, 6, 0).toISOString() }
  try {
    await call('PATCH', '/api/state', { body: JSON.stringify({ voided: [gone] }) })
    await call('GET', '/api/report/records.pdf')
    await call('GET', `/api/report/records.pdf?key=${key}`, { headers: PHONE })
    assert.deepEqual(asked, [{ shared: false }, { shared: true }])
    await call('PATCH', '/api/state', { body: JSON.stringify({ voided: [] }) })
    await call('GET', '/api/report/records.pdf')
    await call('GET', `/api/report/records.pdf?key=${key}`, { headers: PHONE })
    assert.equal(asked.length, 3, '沒有作廢記錄時，手機和這台電腦的內容相同，只轉一次')
  } finally {
    setPdfRenderer(null)
    await share({ enabled: false })
    await call('PATCH', '/api/state', { body: JSON.stringify({ voided: [] }) })
  }
})

test('其他網站不能借這台電腦的瀏覽器下載名單或打開分享', async () => {
  const cross = { Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site' }
  assert.equal((await call('GET', '/api/report/records.xlsx', { headers: cross })).status, 403)
  assert.equal((await call('POST', '/api/report/share', { headers: { ...cross, Origin: 'https://evil.example' }, body: '{"enabled":true}' })).status, 403)
  assert.equal(json(await call('GET', '/api/report/share')).enabled, false)
})

test('PDF：桌面版提供轉檔後才有；內容沒變時不重複轉檔，同時進來的請求只轉一次', async () => {
  assert.equal((await call('GET', '/api/report/records.pdf')).status, 501)
  let renders = 0
  setPdfRenderer(async () => {
    renders += 1
    await new Promise((resolve) => setTimeout(resolve, 30))
    return Buffer.from(`%PDF-1.4 fake ${renders}`)
  })
  try {
    const info = await share({ enabled: true })
    assert.equal(info.pdf, true)
    const { getReportShare } = await import('./report-share.js')
    const key = getReportShare().key
    const page = await call('GET', `/api/report/page?key=${key}`, { headers: PHONE })
    assert.ok(page.text.includes(`href="records.pdf?key=${key}"`))

    const all = await Promise.all([1, 2, 3].map(() => call('GET', `/api/report/records.pdf?key=${key}`, { headers: PHONE })))
    for (const res of all) {
      assert.equal(res.status, 200)
      assert.equal(res.headers['content-type'], 'application/pdf')
      assert.equal(res.text, '%PDF-1.4 fake 1')
    }
    assert.equal(renders, 1)

    const more = { id: 'r4', person: person('T004', '林志明'), prizeId: 'p3', prizeName: '二等獎', gift: '無線降噪耳機', round: 'd', time: new Date(2027, 0, 15, 21, 0, 0).toISOString() }
    await call('PATCH', '/api/state', { body: JSON.stringify({ appendRecords: [more] }) })
    assert.equal((await call('GET', '/api/report/records.pdf')).text, '%PDF-1.4 fake 2')

    const extra = { id: 'r6', person: person('T006', '又一位'), prizeId: 'p3', prizeName: '二等獎', gift: '無線降噪耳機', round: 'e', time: new Date(2027, 0, 15, 21, 10, 0).toISOString() }
    await call('PATCH', '/api/state', { body: JSON.stringify({ appendRecords: [extra] }) })
    setPdfRenderer(async () => { throw new Error('boom') })
    const failed = await call('GET', '/api/report/records.pdf')
    assert.equal(failed.status, 500)
    assert.ok(!failed.text.includes('boom'))
  } finally {
    setPdfRenderer(null)
    await share({ enabled: false })
  }
})

test('快速匯入：範本下載與 Excel 解析只給這台電腦；不是 Excel 或太大的檔案會說明原因', async () => {
  assert.equal((await call('GET', '/api/quick-import/template', { headers: { ...PHONE, 'x-remote-token': getRemoteState().token } })).status, 403)
  assert.equal((await call('POST', '/api/quick-import/parse', { headers: { ...PHONE, 'x-remote-token': getRemoteState().token }, body: 'x' })).status, 403)

  const template = await call('GET', '/api/quick-import/template')
  assert.equal(template.status, 200)
  assert.match(template.headers['content-disposition'], /filename\*=UTF-8''%E5%BF%AB%E9%80%9F/)

  const parsed = await call('POST', '/api/quick-import/parse', { body: template.buffer })
  assert.equal(parsed.status, 200)
  assert.deepEqual(json(parsed).sheets.map((s) => s.name), ['說明', '獎項', '設定', '名單', '資深同仁', '主管'])

  const notExcel = await call('POST', '/api/quick-import/parse', { body: Buffer.from('姓名,部門\n王小明,研發部') })
  assert.equal(notExcel.status, 400)
  assert.match(json(notExcel).error, /不是 Excel/)

  const empty = await call('POST', '/api/quick-import/parse', { body: Buffer.alloc(0) })
  assert.equal(empty.status, 400)

  const huge = await call('POST', '/api/quick-import/parse', { headers: { 'content-length': String(11 * 1024 * 1024) }, body: undefined }).catch((error) => ({ status: 413, error }))
  assert.equal(huge.status, 413)
})
