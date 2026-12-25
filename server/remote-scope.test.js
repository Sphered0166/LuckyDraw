/**
 * 配對碼在區域網路上是明文、所有手機共用：拿到它只能遙控，不能改名單、獎項、設定，
 * 也不能寫入不合規則的得主或上傳檔案。執行本程式的電腦不受影響。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test, { after, before, beforeEach } from 'node:test'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-scope-'))
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { startServer } = await import('./index.js')
const { getRemoteState } = await import('./remote.js')
const readFile = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, `${name}.json`), 'utf8'))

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

/** ip 省略時代表電腦本機；手機一律帶配對碼 */
function client(ip) {
  return (method, target, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port, method, path: target, agent: false,
        headers: { ...(ip ? { 'x-test-ip': ip, 'x-remote-token': getRemoteState().token } : {}), ...headers },
      }, (res) => {
        let text = ''
        res.on('data', (chunk) => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, json: text.startsWith('{') ? JSON.parse(text) : null }))
      })
      req.on('error', reject)
      req.end(Buffer.isBuffer(body) ? body : body === undefined ? undefined : JSON.stringify(body))
    })
}
const pc = client()
const phone = client('192.168.1.50')

const people = [
  { id: 'E1', name: '王小明', dept: '研發部' },
  { id: 'E2', name: '林小華', dept: '研發部' },
  { id: 'E3', name: '陳主管', dept: '管理部', zones: ['主管'] },
]
const prizes = [
  { id: 'big', name: '特等獎', gift: '大獎', total: 1, maxDraw: 1 },
  { id: 'small', name: '三等獎', gift: '禮盒', total: 2, maxDraw: 2 },
  { id: 'boss', name: '主管獎', gift: '紅包', total: 1, maxDraw: 1, zones: ['主管'] },
  { id: 'multi', name: '加碼獎', gift: '加碼', total: 2, maxDraw: 2, giftItems: [{ id: 'g1', name: '保溫杯', qty: 1 }, { id: 'g2', name: '禮券', qty: 1 }] },
]
const flow = {
  prizesLoaded: true, activeStepId: null, slideIndex: 0,
  steps: [
    { id: 's-small', kind: 'lottery', title: '', prizeId: 'small', slideAssetIds: [] },
    { id: 's-ppt', kind: 'slides', title: '開場', slideAssetIds: ['a.png', 'b.png'] },
  ],
}
beforeEach(async () => {
  const draw = { ...readFile('settings').draw, maxWinsPerPerson: 1 }
  await pc('PATCH', '/api/state', { people, prizes, records: [], settings: { flow, draw, selectedPrizeId: 'small', batch: 1 } })
})

const win = (id, personId, prizeId, round, extra = {}) => ({
  id, person: { id: personId, name: '（手機傳來的名字）', dept: '' }, prizeId, prizeName: '（手機傳來的獎項）', gift: '（手機傳來的獎品）',
  round, time: '2026-01-01T12:00:00.000Z', ...extra,
})

test('手機不能改名單、獎項、整份中獎記錄或其他設定', async () => {
  await pc('PATCH', '/api/state', { appendRecords: [win('r0', 'E1', 'small', 'round-0')] })
  const title = readFile('settings').copy.title
  const res = await phone('PATCH', '/api/state', {
    people: [], prizes: [{ id: 'x', name: '假獎', gift: '假', total: 99, maxDraw: 99 }], records: [],
    settings: { copy: { title: '被改掉' }, draw: { maxWinsPerPerson: 99 }, audio: { bgmEnabled: true }, roster: { hasId: false, hasDept: false, zones: ['假分區'] } },
  })
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.written, [])
  assert.deepEqual([...res.json.ignored].sort(), ['people', 'prizes', 'records', 'settings.audio', 'settings.copy', 'settings.draw', 'settings.roster'])
  assert.notDeepEqual(readFile('settings').roster?.zones, ['假分區'])
  assert.equal(readFile('people').length, 3)
  assert.equal(readFile('prizes').length, 4)
  assert.equal(readFile('records').length, 1, '中獎記錄不可被清空')
  assert.equal(readFile('settings').copy.title, title)
  assert.equal(readFile('settings').draw.maxWinsPerPerson, 1)
})

test('手機不能上傳、刪除檔案或匯入簡報；電腦可以', async () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  const saved = await pc('POST', '/api/assets?name=bg.png', png, { 'content-type': 'image/png' })
  assert.equal(saved.status, 200)
  assert.equal((await phone('POST', '/api/assets?name=bg.png', png, { 'content-type': 'image/png' })).status, 403)
  assert.equal((await phone('POST', '/api/presentations?name=a.pptx', Buffer.from('PK\u0003\u0004'))).status, 403)
  assert.equal((await phone('DELETE', `/api/assets/${saved.json.id}`)).status, 403)
  assert.equal((await phone('GET', `/api/assets/${saved.json.id}`)).status, 200, '手機仍可讀取背景與投影片')
  assert.equal((await pc('DELETE', `/api/assets/${saved.json.id}`)).status, 200)
})

test('檔名不能把任意內容存成簡報檔', async () => {
  const saved = await pc('POST', '/api/assets?name=evil.pptx', Buffer.from('不是簡報'), { 'content-type': 'application/octet-stream' })
  assert.equal(saved.status, 200)
  assert.doesNotMatch(saved.json.id, /\.pptx$/)
  const media = await pc('POST', '/api/assets?name=song.flac', Buffer.from('fLaC'), { 'content-type': '' })
  assert.match(media.json.id, /\.flac$/, '瀏覽器沒給類型的媒體檔仍依副檔名儲存')
})

test('手機可以切換獎項、本輪人數與流程位置，但改不了流程內容', async () => {
  const res = await phone('PATCH', '/api/state', {
    settings: {
      selectedPrizeId: 'big', batch: 3,
      flow: { ...flow, activeStepId: 's-ppt', slideIndex: 1, steps: [{ id: 'hacked', kind: 'lottery', prizeId: 'big', slideAssetIds: [] }] },
    },
  })
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.ignored, [])
  const saved = readFile('settings')
  assert.equal(saved.selectedPrizeId, 'big')
  assert.equal(saved.batch, 3)
  assert.equal(saved.flow.activeStepId, 's-ppt')
  assert.equal(saved.flow.slideIndex, 1)
  assert.deepEqual(saved.flow.steps.map((s) => s.id), ['s-small', 's-ppt'], '流程的環節只有電腦能改')

  const bad = await phone('PATCH', '/api/state', { settings: { selectedPrizeId: 'nope', batch: -5, flow: { activeStepId: 'hacked', slideIndex: 0 } } })
  assert.deepEqual([...bad.json.ignored].sort(), ['settings.batch', 'settings.flow', 'settings.selectedPrizeId'])
  assert.equal(readFile('settings').selectedPrizeId, 'big')
  assert.equal(readFile('settings').flow.activeStepId, 's-ppt')

  const back = await phone('PATCH', '/api/state', { settings: { flow: { activeStepId: null, slideIndex: 0 } } })
  assert.deepEqual(back.json.ignored, [])
  assert.equal(readFile('settings').flow.activeStepId, null)
})

test('還沒有裝置存過流程時，手機切到獎項環節不會被切換大螢幕清掉', async () => {
  await pc('PATCH', '/api/state', { settings: { flow: { steps: [], activeStepId: null, slideIndex: 0 } } })
  const res = await phone('PATCH', '/api/state', { settings: { flow: { activeStepId: 'prize-small', slideIndex: 0 } } })
  assert.deepEqual(res.json.ignored, [])
  assert.equal((await phone('POST', '/api/display-target', { target: 'stage' })).status, 200)
  assert.equal(readFile('settings').flow.activeStepId, 'prize-small')
})

test('手機不能寫入中獎記錄：得主一律由電腦抽出', async () => {
  // 內容完全合規也一樣：電腦無從確認這些人真的是隨機抽出來的
  const res = await phone('PATCH', '/api/state', {
    appendRecords: [win('r1', 'E1', 'small', 'round-1'), win('r2', 'E2', 'small', 'round-1'), win('m1', 'E3', 'multi', 'round-2', { giftId: 'g2' })],
  })
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.rejectedRounds, ['round-1', 'round-2'])
  assert.equal(readFile('records').length, 0)
  assert.equal((await phone('PATCH', '/api/state', { appendRecords: [{ id: 'f11', round: 'bad' }, null, 'x'] })).json.recordsTotal, 0)

  // 電腦本機照舊可以寫入（開獎、匯入備份、彩排資料）
  const local = await pc('PATCH', '/api/state', { appendRecords: [win('r1', 'E1', 'small', 'round-1')] })
  assert.equal(local.json.recordsTotal, 1)
  // 手機手上已經有、電腦也有的記錄再送一次：不算被退回，也不會重複
  const again = await phone('PATCH', '/api/state', { appendRecords: [win('r1', 'E1', 'small', 'round-1')] })
  assert.deepEqual(again.json.rejectedRounds, [])
  assert.equal(again.json.recordsTotal, 1)
})

test('手機一次送來大量記錄：整批不採用，伺服器不會卡住', async () => {
  const flood = Array.from({ length: 60000 }, () => ({ id: 'a', round: 'a' }))
  const start = Date.now()
  const res = await phone('PATCH', '/api/state', { appendRecords: flood })
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.ignored, ['appendRecords'])
  assert.ok(Date.now() - start < 2000, `花了 ${Date.now() - start} 毫秒`)
  assert.equal(readFile('records').length, 0)
})

test('接力抽獎：手機只能按鈕、跳過、切換與結束，不能自訂場次或刪除進度', async () => {
  const start = { action: 'start', order: 'list', zone: null, prizeIds: ['small'] }
  for (const body of [start, { action: 'preview', zone: null, prizeIds: ['small'] }, { action: 'discard', id: 'x' }, { action: 'resume', id: 'x' }, { action: 'recall', personId: 'E1' }, { action: 'rename-zone', from: 'a', to: 'b' }, { action: 'continue' }, { action: 'reset' }]) {
    assert.equal((await phone('POST', '/api/relay', body)).status, 403, body.action)
  }
  assert.equal((await pc('GET', '/api/relay')).json.session, null)

  const opened = await pc('POST', '/api/relay', start)
  assert.equal(opened.status, 200)
  const sessionId = opened.json.session.id
  assert.equal((await phone('POST', '/api/relay', { action: 'discard', id: sessionId })).status, 403)
  assert.equal((await pc('GET', '/api/relay')).json.session.id, sessionId, '進度還在')
  // 遙控器上的按鈕照常可用
  assert.equal((await phone('POST', '/api/relay', { action: 'press' })).status, 200)
  assert.equal((await phone('POST', '/api/relay', { action: 'pause' })).status, 200)
  await pc('POST', '/api/relay', { action: 'discard', id: sessionId })
})

test('接力抽獎：手機拿不到回合代號，也不能搶先寫入那一回合的得主', async () => {
  const relayFile = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'relay.json'), 'utf8'))
  await pc('POST', '/api/relay', { action: 'start', order: 'list', zone: null, prizeIds: ['small', 'big'] })
  let state
  for (let i = 0; i < 6 && state?.session.step !== 'rolling-gift'; i += 1) state = (await phone('POST', '/api/relay', { action: 'press' })).json
  assert.equal(state.session.step, 'rolling-gift')
  const { turn } = relayFile().session
  assert.ok(turn)
  assert.ok(!JSON.stringify(state).includes(turn), '按鈕的回應不可帶回合代號')
  assert.ok(!JSON.stringify((await phone('GET', '/api/relay')).json).includes(turn), '查詢也不可帶回合代號')

  const onStage = state.session.current.id
  const other = people.find((p) => p.id !== onStage && !p.zones).id
  const forged = await phone('PATCH', '/api/state', { appendRecords: [win('inj', other, 'big', turn)] })
  assert.deepEqual(forged.json.rejectedRounds, [turn])
  await phone('POST', '/api/relay', { action: 'press' })
  const [record] = readFile('records')
  assert.equal(record.person.id, onStage, '得主是台上那一位')
  await pc('POST', '/api/relay', { action: 'end' })
})

/** 以某台裝置的身分收即時訊息，回傳收到的內容 */
function listenLive(headers) {
  const received = []
  const req = http.get({ host: '127.0.0.1', port, path: '/api/events', agent: false, headers }, (res) => {
    let text = ''
    res.setEncoding('utf8')
    res.on('data', (chunk) => {
      text += chunk
      const blocks = text.split('\n\n')
      text = blocks.pop()
      for (const block of blocks) {
        if (/^event: live$/m.test(block)) received.push(JSON.parse(/^data: (.*)$/m.exec(block)[1]))
      }
    })
  })
  req.on('error', () => {})
  return { received, close: () => req.destroy() }
}

test('即時訊息由伺服器標明是否來自這台電腦，手機自己標的不算', async () => {
  const listener = listenLive({})
  try {
    await new Promise((resolve) => setTimeout(resolve, 100))
    await phone('POST', '/api/live', { t: 'stopRequest', from: 'phone-1', seq: 1, _host: true })
    await pc('POST', '/api/live', { t: 'stopRequest', from: 'pc-1', seq: 1 })
    for (let i = 0; i < 50 && listener.received.length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(listener.received.map((m) => [m.from, m._host]), [['phone-1', false], ['pc-1', true]])
  } finally {
    listener.close()
  }
})
