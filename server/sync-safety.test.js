/**
 * 現場最怕的事：中獎記錄遺失、同一輪抽兩次、資料檔壞掉。
 * 用真正的伺服器 + 真正的前端 store / 同步程式，模擬多台裝置（每台各自載入一份模組）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before, beforeEach } from 'node:test'
import vm from 'node:vm'
import { build } from 'esbuild'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-sync-'))
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { startServer } = await import('./index.js')
const { getRemoteState } = await import('./remote.js')
const file = (name) => path.join(dataDir, `${name}.json`)
const readFile = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'))

const src = (rel) => path.resolve(import.meta.dirname, '../src', rel).replaceAll('\\', '/')
const bundle = await build({
  stdin: {
    contents: `export * from '${src('store/useStore.ts')}'; export { useLive } from '${src('store/live.ts')}'; export * from '${src('lib/persist.ts')}'; export { fetchHealth } from '${src('lib/api.ts')}'`,
    resolveDir: src(''), loader: 'ts',
  },
  bundle: true, write: false, format: 'iife', globalName: 'app', platform: 'browser',
})

let server
let base
const devices = []
before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' })
  server = started.server
  base = `http://127.0.0.1:${started.port}`
  // 測試只監聽本機；帶 x-test-ip 的連線假裝來自區域網路。
  // 各裝置共用連線池，同一條連線下一個請求可能換成本機視窗，所以沒帶標頭時要還原。
  server.prependListener('request', (req) => {
    const ip = req.headers['x-test-ip']
    if (ip) Object.defineProperty(req.socket, 'remoteAddress', { value: ip, configurable: true })
    else delete req.socket.remoteAddress
  })
})
after(() => {
  devices.forEach((d) => d.close())
  server.closeAllConnections()
  server.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(check, message, ms = 4000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await wait(20)
  }
  assert.fail(`逾時：${message}`)
}

/**
 * 一台裝置：獨立的 JS 環境，可以斷線（offline）或讓收到的事件延後（asleep）。
 * 給 ip 時代表區域網路上的手機（要配對碼、只有遙控權限）；省略則是電腦本機的視窗。
 */
async function device(role, ip) {
  const d = { offline: false, readsFail: false, asleep: false, queue: [], source: null }
  const lan = ip ? { 'x-test-ip': ip } : {}
  class FakeEventSource {
    constructor(url) {
      this.handlers = {}
      this.abort = new AbortController()
      d.source = this
      void this.run(url)
    }
    addEventListener(type, fn) { this.handlers[type] = fn }
    emit(type, data) {
      if (d.asleep) d.queue.push([type, data])
      else this.handlers[type]?.({ data })
    }
    async run(url) {
      try {
        const res = await fetch(base + url, { signal: this.abort.signal, headers: lan })
        let text = ''
        for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
          d.connected = true
          text += chunk
          const parts = text.split('\n\n')
          text = parts.pop()
          for (const part of parts) {
            const type = /^event: (.*)$/m.exec(part)?.[1]
            if (type) this.emit(type, /^data: (.*)$/m.exec(part)?.[1])
          }
        }
      } catch { /* 關閉 */ }
    }
    close() { this.abort.abort() }
  }
  const target = new EventTarget()
  const window = {
    location: { search: '', hash: ip ? `#/remote?token=${getRemoteState().token}` : '', origin: base },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  }
  const page = new EventTarget()
  const document = Object.assign(page, { hidden: false })
  const memory = new Map()
  const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) }
  const context = vm.createContext({
    window, document, localStorage: storage, sessionStorage: storage, EventSource: FakeEventSource,
    crypto, console, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams, CustomEvent, Event, performance,
    // readsFail：寫得出去、讀不回來（例如回應在半路斷掉）
    fetch: (url, init) => (d.offline || (d.readsFail && !init?.method && url.startsWith('/api/state'))
      ? Promise.reject(new TypeError('offline'))
      : fetch(base + url, { ...init, headers: { ...init?.headers, ...lan } })),
  })
  vm.runInContext(`${bundle.outputFiles[0].text};globalThis.app = app`, context)
  const { app } = context
  await app.hydrate()
  const stopPersist = app.startPersistence()
  const stopLive = app.useLive.getState().init(role)
  Object.assign(d, {
    app,
    setHidden(hidden) {
      document.hidden = hidden
      document.dispatchEvent(new Event('visibilitychange'))
    },
    /** 斷線期間的通知不會重送：醒來時直接漏掉 */
    dropMissed() { d.queue.length = 0 },
    wake() {
      d.asleep = false
      for (const [type, data] of d.queue.splice(0)) d.source?.handlers[type]?.({ data })
    },
    close() { stopLive(); stopPersist() },
  })
  Object.defineProperties(d, {
    data: { get: () => app.useStore.getState() },
    live: { get: () => app.useLive.getState() },
  })
  devices.push(d)
  await until(() => d.connected, '事件連線')
  return d
}

const people = Array.from({ length: 40 }, (_, i) => ({ id: `E${100 + i}`, name: `員工${i}`, dept: '部' }))
const prizes = [{ id: 'p', name: '普獎', gift: '禮盒', total: 30, maxDraw: 30 }]
beforeEach(async () => {
  while (devices.length) devices.pop().close()
  await fetch(`${base}/api/state`, {
    method: 'PATCH',
    body: JSON.stringify({ people, prizes, records: [], settings: { selectedPrizeId: 'p', batch: 5, draw: { ...readFile('settings').draw, batchMax: 5, soundOnDraw: false } } }),
  })
})
const rounds = () => new Set(readFile('records').map((r) => r.round)).size
const winnersUnique = () => new Set(readFile('records').map((r) => r.person.id)).size === readFile('records').length
async function drawOnce(d) {
  d.live.startDraw()
  assert.equal(d.live.snapshot.phase, 'rolling')
  d.live.stopDraw()
}

test('手機開始後休眠，由大螢幕停止；手機醒來不會再抽一次', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote')
  phone.live.startDraw()
  await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕開始滾動')
  phone.asleep = true
  stage.live.stopDraw() // 等不到手機回應，1.2 秒後由大螢幕接手
  await until(() => readFile('records').length === 5, '大螢幕接手開獎')
  const official = readFile('records').map((r) => r.person.id)
  phone.wake()
  await wait(1200)
  assert.deepEqual(readFile('records').map((r) => r.person.id), official, '得主不可增加或改變')
  await until(() => [stage, phone].every((d) => d.live.snapshot.winners.map((w) => w.id).join() === official.join()), '兩台顯示同一份得主')
  assert.equal(phone.data.records.length, 5)
})

test('裝置資料較舊時開獎，不會蓋掉前一輪得主', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote')
  phone.asleep = true // 漏接「資料已更新」的通知
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  const first = readFile('records').map((r) => r.id)
  await drawOnce(phone)
  await until(() => rounds() === 2, '第二輪寫入')
  const all = readFile('records').map((r) => r.id)
  assert.ok(first.every((id) => all.includes(id)), '第一輪得主必須保留')
  await until(() => phone.data.records.length === 10, '手機補回缺少的記錄')
})

test('儲存時網路中斷，恢復後自動補存，期間不被舊資料蓋掉', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  stage.offline = true
  await drawOnce(stage)
  const ids = stage.data.records.map((r) => r.id)
  await wait(700)
  admin.data.setCopy({ title: '另一台改了標題' })
  await until(() => readFile('settings').copy.title === '另一台改了標題', '管理端寫入')
  stage.offline = false
  await until(() => readFile('records').length === 10, '自動補存', 6000)
  assert.equal(readFile('records').map((r) => r.id).join(), ids.join())
  await until(() => stage.data.copy.title === '另一台改了標題', '大螢幕拿到別台的修改')
})

test('剛開獎還沒存檔時，別台的更新不會把新得主洗掉', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await admin.app.flushPersistenceNow()
  await stage.app.reloadFromSource()
  await until(() => readFile('records').length === 5, '得主寫入')
  assert.equal(stage.data.records.length, 5)
})

test('清空記錄後，資料較舊的裝置不會把舊記錄帶回來', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote')
  await drawOnce(stage)
  await until(() => phone.data.records.length === 5, '手機同步第一輪')
  phone.asleep = true
  stage.data.clearRecords()
  stage.live.resetLive()
  await until(() => readFile('records').length === 0, '清空')
  await drawOnce(phone)
  await until(() => readFile('records').length > 0, '新一輪寫入')
  assert.equal(readFile('records').length, 5)
  assert.ok(winnersUnique())
})

test('資料檔損壞時使用上一份備份，不換成示範資料', async () => {
  const save = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  await save({ people: people.slice(0, 20) })
  await save({ people })
  const get = async () => (await (await fetch(`${base}/api/state`)).json()).people
  fs.writeFileSync(file('people'), '[{"id":"E1", "na')
  assert.equal((await get()).length, 20)
  assert.ok(fs.existsSync(`${file('people')}.corrupt`), '損壞的檔案要留存')
  // 記事本存檔會加 BOM，不算損壞
  fs.writeFileSync(file('people'), `\uFEFF${JSON.stringify(people)}`)
  assert.equal((await get()).length, 40)
})

test('別台剛存的修改還沒收到時自己也存檔：不會漏掉對方的修改', { timeout: 20000 }, async () => {
  const phone = await device('remote')
  phone.asleep = true
  const save = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  await save({ prizes: [{ id: 'late', name: '剛加的獎項', gift: '禮物', total: 3, maxDraw: 3 }] })
  phone.data.updateBackground({ dim: 7 })
  await phone.app.flushPersistenceNow()
  await until(() => phone.data.prizes.some((p) => p.id === 'late'), '收到對方的修改')
  assert.equal(phone.data.background.dim, 7)
  await save({ prizes: [{ id: 'p', name: '獎', gift: '禮物', total: 40, maxDraw: 40 }] })
})

test('頁面在背景時別台改了資料：切回前景立刻補上，不必等輪詢', { timeout: 20000 }, async () => {
  const admin = await device('remote')
  admin.setHidden(true)
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ prizes: [...prizes, { id: 'bg', name: '背景時新增', gift: '禮物', total: 1, maxDraw: 1 }] }) })
  await wait(2800)
  assert.ok(!admin.data.prizes.some((p) => p.id === 'bg'), '背景時不輪詢')
  const start = Date.now()
  admin.setHidden(false)
  await until(() => admin.data.prizes.some((p) => p.id === 'bg'), '切回前景後補上')
  assert.ok(Date.now() - start < 1000)
})

test('區域網路上的手機只有遙控權限，仍能切獎、開獎並把得主存進電腦', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.77')
  assert.equal(phone.data.people.length, 40, '手機配對後取得名單')
  phone.data.setBatch(3)
  await phone.app.flushPersistenceNow()
  assert.equal(readFile('settings').batch, 3)
  await drawOnce(phone)
  await until(() => readFile('records').length === 3, '手機開出的得主寫入電腦')
  await until(() => stage.data.records.length === 3 && stage.live.snapshot.phase === 'done', '大螢幕同步揭曉')
  assert.ok(winnersUnique())
  // 手機端被動過手腳（例如改掉名單）也寫不進去，並會被電腦上的資料蓋回來
  phone.data.applyRemote({ people: [] })
  await phone.app.flushPersistenceNow()
  assert.equal(readFile('people').length, 40)
  await until(() => phone.data.people.length === 40, '手機回到電腦上的名單')
})

test('手機用過期資料抽到已中獎的人：這一輪不採用，畫面回到待機', { timeout: 20000 }, async () => {
  const save = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  await save({ people: people.slice(0, 5) })
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.78')
  phone.asleep = true
  phone.readsFail = true // 手機完全沒收到第一輪的結果
  await drawOnce(stage) // 5 個人全部中獎
  await until(() => readFile('records').length === 5, '第一輪寫入')
  phone.dropMissed()
  phone.wake()
  assert.equal(phone.data.records.length, 0, '手機還以為沒有人中過獎')
  await drawOnce(phone)
  assert.equal(phone.live.snapshot.phase, 'done')
  await until(() => stage.live.snapshot.roundId === phone.live.snapshot.roundId, '大螢幕跟著顯示手機開出的這一輪')
  phone.readsFail = false
  await until(() => phone.live.snapshot.phase === 'idle' && phone.data.records.length === 5, '手機取消這一輪並補回記錄')
  await until(() => stage.live.snapshot.phase === 'idle', '大螢幕不再顯示不算數的得主')
  assert.equal(readFile('records').length, 5)
  assert.ok(winnersUnique())
})

test('被退回的一輪之後讀不到電腦上的資料：連線恢復後仍會補回正確的記錄', { timeout: 20000 }, async () => {
  const save = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  await save({ people: people.slice(0, 5) })
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.79')
  phone.asleep = true
  phone.readsFail = true
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  await drawOnce(phone) // 寫入被退回，接著的補拉也失敗
  await wait(1000)
  assert.notEqual(phone.data.records.map((r) => r.id).join(), readFile('records').map((r) => r.id).join(), '此時手機上還是被退回的那一輪')
  phone.readsFail = false
  await until(() => phone.data.records.map((r) => r.id).join() === readFile('records').map((r) => r.id).join(), '輪詢補回電腦上的記錄', 6000)
})

test('手機離線時抽的一輪事後被退回：不會打斷大螢幕正在進行的下一輪', { timeout: 20000 }, async () => {
  const save = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  await save({ people: people.slice(0, 6) })
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.80')
  phone.asleep = true
  phone.offline = true
  await drawOnce(stage) // 6 人裡抽走 5 人
  await until(() => readFile('records').length === 5, '第一輪寫入')
  await drawOnce(phone) // 手機離線，用舊名單自己抽了一輪，大螢幕沒看到
  assert.equal(phone.live.snapshot.phase, 'done')
  stage.live.startDraw() // 大螢幕接著抽最後一人
  assert.equal(stage.live.snapshot.phase, 'rolling')
  phone.offline = false
  await until(() => phone.live.snapshot.phase === 'idle', '手機那一輪被退回', 8000)
  await wait(300)
  assert.equal(stage.live.snapshot.phase, 'rolling', '大螢幕這一輪不可被取消')
  stage.live.stopDraw()
  await until(() => readFile('records').length === 6, '大螢幕這一輪照常寫入')
  assert.ok(winnersUnique())
})

test('手機漏接「回到待機」後帶著上一輪的畫面回來，不會把大螢幕拉回去', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote')
  await drawOnce(phone) // 由手機發起，之後的心跳由它回報
  await until(() => stage.live.snapshot.phase === 'done' && readFile('records').length === 5, '第一輪揭曉')
  phone.asleep = true
  stage.live.resetLive()
  assert.equal(stage.live.snapshot.phase, 'idle')
  await wait(300)
  phone.dropMissed()
  phone.wake()
  assert.equal(phone.live.snapshot.phase, 'done', '手機還停在上一輪')
  await until(() => phone.live.snapshot.phase === 'idle', '手機從心跳補上最新狀態', 8000)
  await wait(3500) // 再經過一次心跳
  assert.equal(stage.live.snapshot.phase, 'idle', '大螢幕不可跳回上一輪的得主')
})

test('滾動中獎項被刪掉：取消這一輪，不會改抽第一個獎項', { timeout: 20000 }, async () => {
  const grand = { id: 'grand', name: '特等獎', gift: '大獎', total: 1, maxDraw: 1 }
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ prizes: [grand, ...prizes] }) })
  const stage = await device('stage')
  assert.equal(stage.data.selectedPrizeId, 'p')
  stage.live.startDraw()
  assert.equal(stage.live.snapshot.prizeId, 'p')
  assert.equal(stage.data.removePrize('p').ok, true)
  stage.live.stopDraw()
  assert.equal(stage.live.snapshot.phase, 'idle')
  await wait(600)
  assert.equal(stage.data.records.length, 0)
  assert.equal(readFile('records').length, 0, '特等獎不可被意外抽出')
})

test('大螢幕重新整理後開始抽獎：久未同步的手機醒來，不會用上一輪的畫面蓋掉它', { timeout: 20000 }, async () => {
  const oldStage = await device('stage')
  const phone = await device('remote')
  await drawOnce(oldStage)
  await until(() => phone.live.snapshot.phase === 'done' && readFile('records').length === 5, '第一輪揭曉')
  const firstRound = phone.live.snapshot.roundId
  phone.asleep = true
  devices.splice(devices.indexOf(oldStage), 1)[0].close()
  const stage = await device('stage') // 重新整理：沒有人回應，它不知道之前的狀態
  stage.live.startDraw()
  assert.equal(stage.live.snapshot.phase, 'rolling')
  phone.wake() // 手機這時才回報它手上的上一輪
  await wait(300)
  assert.equal(stage.live.snapshot.phase, 'rolling', '滾動不可被打斷')
  stage.live.stopDraw()
  await until(() => rounds() === 2, '第二輪寫入')
  const second = stage.live.snapshot.roundId
  assert.notEqual(second, firstRound)
  await until(() => phone.live.snapshot.roundId === second && phone.live.snapshot.phase === 'done', '手機跟上第二輪', 8000)
  await wait(3500) // 再經過一次心跳
  assert.equal(stage.live.snapshot.roundId, second, '大螢幕不可跳回第一輪的得主')
})

test('大螢幕漏接「回到待機」：手機會把最新狀態補給它', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote')
  await drawOnce(stage)
  await until(() => phone.live.snapshot.phase === 'done', '手機看到揭曉')
  // 兩台已經互相認得：之後手機不會再主動向大螢幕回報，只能靠這次修正的機制補上
  await until(() => phone.live.peers.some((p) => p.role === 'stage'), '手機認得大螢幕', 5000)
  stage.asleep = true
  phone.live.resetLive()
  await wait(300)
  stage.dropMissed()
  stage.wake()
  assert.equal(stage.live.snapshot.phase, 'done', '大螢幕還停在得主畫面')
  await until(() => stage.live.snapshot.phase === 'idle', '大螢幕補上待機狀態', 8000)
  assert.equal(phone.live.snapshot.phase, 'idle')
})

test('收到格式不對的即時訊息：畫面維持原狀', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const bad = { phase: 'done', winners: null, ownerId: 'x', prizeId: 'p', batch: 1, roundId: 'z', roundIndex: 1, clock: 1e15, by: 'x' }
  for (const snapshot of [bad, null, { ...bad, winners: [], phase: 'boom' }, { ...bad, winners: [], clock: 'soon' }]) {
    await fetch(`${base}/api/live`, { method: 'POST', body: JSON.stringify({ t: 'phase', from: 'x', intent: 'reset', snapshot }) })
  }
  await wait(300)
  assert.equal(stage.live.snapshot.phase, 'idle')
  assert.deepEqual([...stage.live.snapshot.winners], [])
  await drawOnce(stage) // 壞訊息帶的超大時鐘不影響之後的抽獎
  await until(() => readFile('records').length === 5, '照常開獎')
})
