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
const { relayAction, relayView } = await import('./relay.js')
const file = (name) => path.join(dataDir, `${name}.json`)
const readFile = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'))

const src = (rel) => path.resolve(import.meta.dirname, '../src', rel).replaceAll('\\', '/')
const bundle = await build({
  stdin: {
    contents: `export * from '${src('store/useStore.ts')}'; export { useLive } from '${src('store/live.ts')}'; export * from '${src('lib/persist.ts')}'; export { fetchHealth } from '${src('lib/api.ts')}'; export { requestVoid } from '${src('lib/voidRequest.ts')}'; export { cueRedraw } from '${src('lib/redrawCue.ts')}'; export { prepareDraw } from '${src('lib/flowCue.ts')}'; export { useRelay } from '${src('store/relay.ts')}'`,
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
  const d = { offline: false, readsFail: false, asleep: false, queue: [], source: null, heldRead: null, onSave: null, saveLag: 0, saveGate: null }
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
    fetch: async (url, init) => {
      const state = url.startsWith('/api/state')
      if (d.offline || (d.readsFail && !init?.method && state)) throw new TypeError('offline')
      // saveLag：存檔在路上耽擱了一下才到伺服器
      if (state && init?.method && d.saveLag) await wait(d.saveLag)
      const sent = fetch(base + url, { ...init, headers: { ...init?.headers, ...lan } })
      if (!state) return sent
      if (init?.method) {
        // saveGate：伺服器已經存好，但回應遲遲沒有送達
        if (d.saveGate) {
          const res = await sent
          await d.saveGate
          return res
        }
        // 存檔已送出：通知測試，並讓回應晚一點到
        const hook = d.onSave
        if (!hook) return sent
        d.onSave = null
        const res = await sent
        hook()
        await wait(150)
        return res
      }
      const held = d.heldRead
      if (!held) return sent
      // 伺服器照當下的資料回答了，但回應卡在路上，等測試放行才送達
      d.heldRead = null
      const res = await sent
      const body = await res.text()
      held.answered = true
      await held.gate
      return new Response(body, { status: res.status })
    },
  })
  vm.runInContext(`${bundle.outputFiles[0].text};globalThis.app = app`, context)
  const { app } = context
  await app.hydrate()
  const stopPersist = app.startPersistence()
  const stopLive = app.useLive.getState().init(role)
  Object.assign(d, {
    app,
    window,
    setHidden(hidden) {
      document.hidden = hidden
      document.dispatchEvent(new Event('visibilitychange'))
    },
    /** 下一次讀取全部資料時：伺服器立刻回答，回應等呼叫 release() 才送達 */
    holdNextRead() {
      const held = { answered: false }
      held.gate = new Promise((resolve) => { held.release = resolve })
      d.heldRead = held
      return held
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
    body: JSON.stringify({ people, prizes, records: [], voided: [], settings: { selectedPrizeId: 'p', batch: 5, roster: { hasId: true, hasDept: true, zones: [] }, draw: { ...readFile('settings').draw, batchMax: 5, soundOnDraw: false } } }),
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

test('開獎存檔的同時，較早讀取的舊資料才送達：剛抽出的得主不會從這台消失', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const read = stage.holdNextRead()
  const reload = stage.app.reloadFromSource() // 伺服器回答時還沒有人中獎
  await until(() => read.answered, '伺服器已回答讀取')
  stage.onSave = read.release // 開獎的存檔一送出，舊資料就送達；存檔的回應比它晚到
  await drawOnce(stage)
  await reload
  await until(() => readFile('records').length === 5, '第一輪寫入')
  await wait(400)
  assert.equal(stage.data.records.length, 5, '這台仍然記得剛抽出的得主')
  await drawOnce(stage)
  await until(() => readFile('records').length === 10, '第二輪寫入')
  assert.ok(winnersUnique(), '同一個人不會中兩次')
})

test('讀取在等前一次存檔時又開了獎：等新的存檔也有結果才讀，得主不會消失', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  stage.onSave = () => {} // 第一次存檔的回應晚一點到
  stage.data.setCopy({ title: '先存一次設定' })
  const firstSave = stage.app.flushPersistenceNow()
  await wait(20) // 第一次存檔已經送出、還沒有回應
  const read = stage.holdNextRead()
  const reload = stage.app.reloadFromSource() // 存檔還在路上，先等
  stage.saveLag = 40 // 開獎的存檔比接下來的讀取晚到伺服器
  await drawOnce(stage)
  await firstSave
  await until(() => readFile('records').length === 5, '得主寫入')
  await wait(100)
  read.release()
  await reload
  await wait(200)
  assert.equal(stage.data.records.length, 5, '這台仍然記得剛抽出的得主')
})

test('存檔遲遲沒有回應時：讀取不會一直卡住，回應到了之後照常同步', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  let arrive
  stage.saveGate = new Promise((resolve) => { arrive = resolve })
  stage.data.setCopy({ title: '回應卡住的存檔' })
  await until(() => readFile('settings').copy.title === '回應卡住的存檔', '伺服器已存好')
  const started = Date.now()
  await stage.app.reloadFromSource()
  assert.ok(Date.now() - started < 8000, '讀取有等候上限')
  stage.saveGate = null
  arrive()
  admin.data.setCopy({ title: '別台後來的修改' })
  await until(() => stage.data.copy.title === '別台後來的修改', '之後照常同步', 8000)
})

test('兩次讀取的回應順序顛倒：較早讀到的舊資料不會蓋掉較新的', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  const read = stage.holdNextRead()
  const stale = stage.app.reloadFromSource()
  await until(() => read.answered, '伺服器已回答讀取')
  admin.data.setCopy({ title: '後來才改的標題' })
  await until(() => stage.data.copy.title === '後來才改的標題', '大螢幕拿到新的標題')
  read.release()
  await stale
  assert.equal(stage.data.copy.title, '後來才改的標題')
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

test('清空記錄與流程改變的通知走共用的即時連線：大螢幕不必另外開一條', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const got = []
  for (const type of ['records-cleared', 'flow-changed']) stage.window.addEventListener(`lucky-night:${type}`, () => got.push(type))
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '寫入得主')
  const patch = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  await patch({ records: [], voided: [] })
  await until(() => got.includes('records-cleared'), '收到清空通知')
  await patch({ settings: { flow: { ...readFile('settings').flow, slideIndex: 0 } } })
  await until(() => got.includes('flow-changed'), '收到流程通知')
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

/* ---------------- 區域網路上的手機：只送出開始與停止，得主由電腦上的視窗抽出 ---------------- */

const sameWinners = (d) => d.live.snapshot.winners.map((w) => w.id).join() === readFile('records').map((r) => r.person.id).join()
const knowsStage = (d) => until(() => d.live.peers.some((p) => p.role === 'stage'), '認得大螢幕', 5000)

test('區域網路上的手機只有遙控權限：切獎、按開始與停止，由電腦抽出得主並存檔', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.77')
  assert.equal(phone.data.people.length, 40, '手機配對後取得名單')
  phone.data.setBatch(3)
  await phone.app.flushPersistenceNow()
  assert.equal(readFile('settings').batch, 3)
  phone.live.startDraw()
  assert.equal(phone.live.snapshot.phase, 'rolling')
  await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕跟著滾動')
  phone.live.stopDraw()
  assert.equal(phone.data.records.length, 0, '手機自己不抽')
  await until(() => readFile('records').length === 3, '電腦抽出的得主寫入')
  await until(() => phone.live.snapshot.phase === 'done' && phone.data.records.length === 3, '手機看到結果')
  assert.equal(stage.live.snapshot.ownerId, stage.app.CLIENT_ID, '這一輪由大螢幕開出')
  assert.ok(sameWinners(phone) && sameWinners(stage))
  assert.ok(winnersUnique())
  // 手機端被動過手腳（例如改掉名單）也寫不進去，並會被電腦上的資料蓋回來
  phone.data.applyRemote({ people: [] })
  await phone.app.flushPersistenceNow()
  assert.equal(readFile('people').length, 40)
  await until(() => phone.data.people.length === 40, '手機回到電腦上的名單')
})

test('手機的資料過期時按開始：電腦用自己的名單判斷，不會重複抽到人', { timeout: 20000 }, async () => {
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
  phone.live.startDraw()
  assert.equal(phone.live.snapshot.phase, 'rolling')
  await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕跟著滾動')
  phone.live.stopDraw()
  await until(() => stage.live.snapshot.phase === 'idle' && phone.live.snapshot.phase === 'idle', '電腦發現已經沒有人可抽，取消這一輪')
  assert.equal(readFile('records').length, 5)
  assert.ok(winnersUnique())
})

test('手機端被動手腳、自己寫入得主：電腦不收，手機上的資料會被改回來', { timeout: 20000 }, async () => {
  await device('stage')
  const phone = await device('remote', '192.168.1.79')
  phone.readsFail = true // 寫入被退回後，接著的補拉也失敗
  phone.data.pushRecords([{ id: 'fake-1', person: { ...people[0] }, prizeId: 'p', prizeName: '普獎', gift: '禮盒', round: 'fake-round', time: new Date().toISOString() }])
  await phone.app.flushPersistenceNow()
  await wait(500)
  assert.equal(readFile('records').length, 0)
  assert.equal(phone.data.records.length, 1, '此時手機上還留著那一筆')
  phone.readsFail = false
  await until(() => phone.data.records.length === 0, '輪詢改回電腦上的記錄', 6000)
})

test('電腦上沒有開著的視窗時：手機不會自己開獎或取消；電腦開了視窗後再按一次停止就開獎', { timeout: 20000 }, async () => {
  const phone = await device('remote', '192.168.1.80')
  phone.live.startDraw()
  assert.equal(phone.live.snapshot.phase, 'rolling')
  phone.live.stopDraw()
  await wait(4500) // 超過等待時間
  assert.equal(phone.live.snapshot.phase, 'rolling', '手機不能替電腦決定這一輪的結果')
  assert.equal(readFile('records').length, 0)
  const stage = await device('stage')
  await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕從手機得知正在滾動', 5000)
  phone.live.stopDraw()
  await until(() => readFile('records').length === 5, '電腦開獎')
  await until(() => phone.live.snapshot.phase === 'done' && sameWinners(phone), '手機看到結果')
})

test('手機按停止後收不到結果（鎖屏、訊號不穩）：已開出的得主不會被手機取消', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.84')
  phone.live.startDraw()
  await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕跟著滾動')
  phone.live.stopDraw()
  phone.asleep = true
  await until(() => readFile('records').length === 5, '電腦開獎')
  await wait(4500) // 手機等不到結果的這段時間
  phone.dropMissed()
  phone.wake()
  await until(() => phone.live.snapshot.phase === 'done' && sameWinners(phone), '手機補上結果', 8000)
  assert.equal(stage.live.snapshot.phase, 'done', '大螢幕上的得主不可被清掉')
  assert.ok(sameWinners(stage))
})

test('電腦一時沒有回應、過一陣子才開獎：手機不會先宣告取消', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const phone = await device('remote', '192.168.1.85')
  phone.live.startDraw()
  await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕跟著滾動')
  stage.asleep = true
  phone.live.stopDraw()
  await wait(4500)
  assert.equal(phone.live.snapshot.phase, 'rolling', '結果還沒出來，手機維持滾動')
  stage.wake()
  await until(() => readFile('records').length === 5, '電腦開獎')
  await until(() => [stage, phone].every((d) => d.live.snapshot.phase === 'done' && sameWinners(d)), '兩台都顯示得主')
  await wait(500)
  assert.equal(rounds(), 1)
})

test('手機沒有回應時，自動停止仍由電腦計時', { timeout: 20000 }, async () => {
  const setAutoStop = (autoStopSeconds) => fetch(`${base}/api/state`, {
    method: 'PATCH', body: JSON.stringify({ settings: { draw: { ...readFile('settings').draw, autoStopSeconds } } }),
  })
  await setAutoStop(1)
  try {
    const stage = await device('stage')
    const phone = await device('remote', '192.168.1.86')
    phone.live.startDraw()
    await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕跟著滾動')
    phone.offline = true // 手機鎖屏或斷線，它自己的計時器幫不上忙
    await until(() => readFile('records').length === 5, '時間到由電腦開獎', 5000)
  } finally {
    await setAutoStop(0)
  }
})

test('手機一時連不上電腦，也不會把自己當成電腦來開獎', { timeout: 20000 }, async () => {
  await device('stage')
  const phone = await device('remote', '192.168.1.87')
  phone.offline = true
  assert.equal(await phone.app.fetchHealth(), null)
  phone.live.startDraw()
  assert.equal(phone.live.snapshot.ownerId, '')
  phone.live.stopDraw()
  assert.equal(phone.live.snapshot.phase, 'rolling', '手機不開獎')
  assert.equal(phone.data.records.length, 0)
})

test('有人用配對碼偽造即時訊息：改不了進行中的這一輪，也不能讓大螢幕顯示假得主', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await knowsStage(admin)
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  const firstRound = stage.live.snapshot.roundId
  const official = () => readFile('records').map((r) => r.person.id).join()
  const forge = (msg) => fetch(`${base}/api/live`, {
    method: 'POST', headers: { 'x-test-ip': '192.168.1.99', 'x-remote-token': getRemoteState().token },
    body: JSON.stringify({ from: 'intruder', ...msg }),
  })
  const snapshot = (extra) => ({
    phase: 'rolling', ownerId: '', prizeId: 'p', batch: 5, winners: [], roundId: '', roundIndex: 0,
    clock: Date.now() + 1e7, by: 'zz', ...extra,
  })
  const shown = (d) => d.live.snapshot.winners.map((w) => w.id).join()

  // 假的得主畫面：沒有這一輪的記錄就不採用；冒用已存在的輪次，也只會顯示記錄裡真正的得主
  await forge({ t: 'phase', intent: 'reset', snapshot: snapshot({ phase: 'done', roundId: 'no-such-round', winners: [{ id: 'evil', name: '假得主', dept: '' }] }) })
  await forge({ t: 'phase', intent: 'reset', snapshot: snapshot({ phase: 'done', roundId: firstRound, winners: [{ id: 'evil', name: '假得主', dept: '' }] }) })
  await wait(300)
  for (const d of [stage, admin]) assert.equal(shown(d), official(), '只顯示記錄裡的得主')

  // 輪次代號不是字串、或沿用已開出的輪次：不開始
  await forge({ t: 'phase', intent: 'commit', snapshot: snapshot({ drawId: { a: 1 } }) })
  await forge({ t: 'phase', intent: 'commit', snapshot: snapshot({ drawId: firstRound }) })
  await forge({ t: 'stopRequest', seq: 1 })
  await wait(1800)
  assert.equal(readFile('records').length, 5, '不會多抽')
  assert.notEqual(stage.live.snapshot.phase, 'rolling')

  // 電腦正在滾動時，改不了這一輪要抽的獎項與輪次代號，冒充電腦離線也沒用
  stage.live.startDraw()
  const { drawId, prizeId } = stage.live.snapshot
  await until(() => admin.live.snapshot.phase === 'rolling', '控制台跟著滾動')
  await forge({ t: 'phase', intent: 'commit', snapshot: snapshot({ drawId: firstRound, prizeId: 'other', ownerId: stage.app.CLIENT_ID }) })
  await forge({ t: 'phase', intent: 'reset', snapshot: snapshot({ drawId: 'forged-draw', batch: 1 }) })
  await forge({ t: 'bye', from: stage.app.CLIENT_ID, role: 'stage' })
  await wait(300)
  for (const d of [stage, admin]) assert.deepEqual([d.live.snapshot.drawId, d.live.snapshot.prizeId, d.live.snapshot.batch], [drawId, prizeId, 5])
  stage.live.stopDraw()
  await until(() => readFile('records').length === 10, '這一輪照常開獎')
  await wait(1500)
  assert.equal(readFile('records').length, 10)
  assert.equal(rounds(), 2)
  assert.equal(stage.live.snapshot.roundId, drawId)
})

test('有人用配對碼送出格式不對的輪次編號：大螢幕不採用，輪次以電腦上的記錄為準', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  const { roundId } = stage.live.snapshot
  const forge = (roundIndex) => fetch(`${base}/api/live`, {
    method: 'POST', headers: { 'x-test-ip': '192.168.1.99', 'x-remote-token': getRemoteState().token },
    body: JSON.stringify({
      t: 'phase', from: 'intruder', intent: 'reset',
      snapshot: { phase: 'done', ownerId: '', prizeId: 'p', batch: 5, winners: [], roundId, roundIndex, clock: Date.now() + 1e6, by: 'zz' },
    }),
  })
  // 拿去比大小會出錯的值：大螢幕繪製時整頁會壞掉
  for (const bad of [{ valueOf: 1, toString: 1 }, '1', null, 1.5, -1]) await forge(bad)
  await wait(300)
  assert.equal(stage.live.snapshot.roundIndex, 1)
  assert.equal(stage.live.snapshot.by, stage.app.CLIENT_ID, '格式不對的訊息沒有被採用')
  await forge(99)
  await until(() => stage.live.snapshot.by === 'zz', '格式正確的訊息照常處理')
  assert.equal(stage.live.snapshot.roundIndex, 1, '第幾輪看電腦上的記錄，不看對方報的數字')
  assert.equal(stage.live.snapshot.winners.length, 5)
})

test('有人用配對碼送出超大的時鐘值：伺服器不轉發，之後各裝置照常同步', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  const phone = await device('remote', '192.168.1.81')
  await knowsStage(admin)
  const forge = (clock) => fetch(`${base}/api/live`, {
    method: 'POST', headers: { 'x-test-ip': '192.168.1.99', 'x-remote-token': getRemoteState().token },
    body: JSON.stringify({
      t: 'phase', from: 'intruder', intent: 'reset',
      snapshot: { phase: 'idle', ownerId: '', prizeId: 'p', batch: 5, winners: [], roundId: '', roundIndex: 0, clock, by: 'zz' },
    }),
  })
  // 只差 1 就到上限：照收的話，之後每台發出的狀態都會超過上限而被其他裝置丟掉
  for (const clock of [99999999999999, Number.MAX_SAFE_INTEGER, 'soon', null]) {
    assert.equal((await forge(clock)).status, 400)
  }
  await wait(300)
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  const shown = (d) => d.live.snapshot.winners.map((w) => w.id).join()
  await until(() => admin.live.snapshot.phase === 'done' && shown(admin) === shown(stage), '控制台看到這一輪的得主')
  await until(() => phone.live.snapshot.phase === 'done', '手機看到這一輪的得主')
  phone.live.startDraw()
  await until(() => stage.live.snapshot.phase === 'rolling', '手機還能開始下一輪')
  phone.live.stopDraw()
  await until(() => readFile('records').length === 10, '第二輪寫入')
  // 手機自己的時間比電腦快一些是正常的，不能被擋
  assert.equal((await forge(Date.now() + 3 * 24 * 3600 * 1000)).status, 200)
})

test('電腦上同時開著大螢幕和控制台：手機開的一輪只由大螢幕抽一次', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  const phone = await device('remote', '192.168.1.81')
  await knowsStage(admin)
  phone.live.startDraw()
  await until(() => [stage, admin].every((d) => d.live.snapshot.phase === 'rolling'), '電腦上的視窗跟著滾動')
  phone.live.stopDraw()
  await until(() => readFile('records').length === 5, '得主寫入')
  assert.equal(stage.live.snapshot.ownerId, stage.app.CLIENT_ID, '由大螢幕開出')
  await wait(1500) // 過了接手的等待時間，控制台不可再抽一次
  assert.equal(readFile('records').length, 5)
  assert.equal(rounds(), 1)
  await until(() => [stage, admin, phone].every(sameWinners), '三台顯示同一份得主')
})

test('大螢幕沒有回應時：由電腦上的控制台接手，抽出手機開的這一輪', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  const phone = await device('remote', '192.168.1.82')
  await knowsStage(admin)
  phone.live.startDraw()
  await until(() => [stage, admin].every((d) => d.live.snapshot.phase === 'rolling'), '電腦上的視窗跟著滾動')
  stage.asleep = true
  phone.live.stopDraw()
  await until(() => readFile('records').length === 5, '控制台接手開獎')
  await until(() => phone.live.snapshot.phase === 'done' && sameWinners(phone), '手機看到結果')
  const official = readFile('records').map((r) => r.id).join()
  stage.wake() // 大螢幕這時才處理停止的要求
  await until(() => sameWinners(stage) && stage.live.snapshot.phase === 'done', '大螢幕改顯示正式的得主')
  await wait(500)
  assert.equal(readFile('records').map((r) => r.id).join(), official, '得主不可增加或改變')
})

test('設定了自動停止：手機按開始後時間到，由電腦抽出', { timeout: 20000 }, async () => {
  const setAutoStop = (autoStopSeconds) => fetch(`${base}/api/state`, {
    method: 'PATCH', body: JSON.stringify({ settings: { draw: { ...readFile('settings').draw, autoStopSeconds } } }),
  })
  await setAutoStop(1)
  try {
    await device('stage')
    const phone = await device('remote', '192.168.1.83')
    phone.live.startDraw()
    assert.equal(phone.live.snapshot.phase, 'rolling')
    await until(() => readFile('records').length === 5, '時間到自動開獎', 5000)
    await until(() => phone.live.snapshot.phase === 'done', '手機看到結果')
  } finally {
    await setAutoStop(0)
  }
})

test('自動停止：從控制台開始後把控制台關掉，時間到由大螢幕揭曉；兩個視窗都開著時只開一輪', { timeout: 20000 }, async () => {
  const setAutoStop = (autoStopSeconds) => fetch(`${base}/api/state`, {
    method: 'PATCH', body: JSON.stringify({ settings: { draw: { ...readFile('settings').draw, autoStopSeconds } } }),
  })
  await setAutoStop(1)
  try {
    const stage = await device('stage')
    const admin = await device('admin')
    await knowsStage(admin)
    admin.live.startDraw()
    await until(() => readFile('records').length === 5, '兩個視窗都開著', 5000)
    assert.equal(stage.live.snapshot.ownerId, admin.app.CLIENT_ID, '由發起的控制台開出')
    await wait(2000) // 大螢幕自己的計時與接手的等待都過了
    assert.equal(rounds(), 1)

    await until(() => admin.data.records.length === 5 && stage.data.records.length === 5, '同步')
    admin.live.startDraw()
    await until(() => stage.live.snapshot.phase === 'rolling', '大螢幕跟著滾動')
    admin.close()
    await until(() => readFile('records').length === 10, '控制台關掉後', 5000)
    assert.equal(stage.live.snapshot.phase, 'done')
    assert.equal(rounds(), 2)
    assert.ok(winnersUnique())
  } finally {
    await setAutoStop(0)
  }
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

test('分區改名會存檔並同步到其他裝置', { timeout: 20000 }, async () => {
  const admin = await device('admin')
  const stage = await device('stage')
  assert.equal(admin.data.addZone('資深').ok, true)
  assert.equal(admin.data.addPerson({ name: '臨時加入', zones: ['資深'] }).ok, true)
  admin.data.setPrizeZones('p', ['資深', ''])
  const renamed = admin.data.renameZone('資深', '老鳥')
  assert.deepEqual([renamed.ok, renamed.people], [true, 1])
  await until(() => readFile('people').some((p) => p.zones?.includes('老鳥')), '改名後的名單寫入')
  await until(() => readFile('settings').roster.zones.includes('老鳥'), '分區清單寫入')
  assert.deepEqual(readFile('settings').roster.zones, ['老鳥'])
  assert.deepEqual(readFile('prizes').find((p) => p.id === 'p').zones, ['老鳥', ''])
  assert.ok(!JSON.stringify(readFile('people')).includes('資深'))
  await until(() => stage.data.people.some((p) => p.zones?.includes('老鳥')) && stage.data.roster.zones.includes('老鳥'), '大螢幕同步')
  assert.deepEqual([...stage.data.prizes.find((p) => p.id === 'p').zones], ['老鳥', ''])
})

test('名單設定、分區與單筆新增的人會存檔，並同步到其他裝置', { timeout: 20000 }, async () => {
  const admin = await device('admin')
  const stage = await device('stage')
  admin.data.updateRoster({ hasId: false })
  assert.equal(admin.data.addZone('資深').ok, true)
  assert.equal(admin.data.addPerson({ name: '臨時加入', zones: ['資深'] }).ok, true)
  await until(() => readFile('people').some((p) => p.name === '臨時加入'), '新增的人寫入')
  assert.deepEqual(readFile('settings').roster, { hasId: false, hasDept: true, zones: ['資深'] })
  await until(() => stage.data.roster.hasId === false && stage.data.people.some((p) => p.name === '臨時加入'), '大螢幕同步')
  assert.deepEqual([...stage.data.roster.zones], ['資深'])
})

test('管理端畫面較舊時作廢一筆：只動那一筆，不會蓋掉大螢幕剛抽出的得主', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => readFile('records').length === 5 && admin.data.records.length === 5, '第一輪同步到管理端')
  admin.readsFail = true // 管理端之後讀不到新資料，畫面停在第一輪
  await drawOnce(stage)
  await until(() => readFile('records').length === 10, '第二輪寫入')
  assert.equal(admin.data.records.length, 5)

  const target = admin.data.records[0]
  const res = await admin.app.requestVoid([target.id])
  assert.equal(res.ok, true)
  assert.equal(readFile('records').length, 9, '只少了作廢的那一筆')
  assert.equal(rounds(), 2, '第二輪的得主都還在')
  assert.ok(!readFile('records').some((r) => r.id === target.id))
  assert.deepEqual(readFile('voided').map((r) => r.id), [target.id])

  admin.readsFail = false
  await until(() => admin.data.records.length === 9 && admin.data.voided.length === 1, '管理端補上最新資料')
  await until(() => stage.data.records.length === 9 && stage.data.voided.length === 1, '大螢幕同步')
  assert.equal(readFile('records').length, 9, '之後的同步也不會把它加回來')
})

test('大螢幕還停在揭曉畫面時作廢其中一位：回到待機，不再顯示他', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => admin.live.snapshot.phase === 'done' && admin.data.records.length === 5, '管理端看到揭曉')
  const res = await admin.app.requestVoid([admin.data.records[0].id])
  assert.equal(res.ok, true)
  await until(() => stage.live.snapshot.phase === 'idle', '大螢幕回到待機')
  assert.equal(stage.live.snapshot.winners.length, 0)
})

test('作廢並重抽：大螢幕切到該獎項，本輪人數等於作廢的人數（換獎項與人數同一次讀到也一樣）', { timeout: 20000 }, async () => {
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ prizes: [...prizes, { id: 'q', name: '加碼獎', gift: '禮券', total: 2, maxDraw: 2 }] }) })
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => admin.data.records.length === 5, '第一輪同步到管理端')
  admin.data.setSelectedPrize('q')
  await until(() => stage.data.selectedPrizeId === 'q', '大螢幕跟著換到下一個獎項')
  assert.equal(admin.data.batch, 2, '切換前的本輪人數剛好等於待會要重抽的人數')

  const ids = admin.data.records.slice(0, 2).map((r) => r.id)
  stage.readsFail = true // 大螢幕這段時間讀不到資料：恢復後一次讀到「換回獎項」與「重抽人數」
  const res = await admin.app.requestVoid(ids, { redraw: true })
  assert.equal(res.ok, true)
  const cue = await admin.app.cueRedraw(res.done)
  assert.deepEqual([cue.kind, cue.title, cue.count], ['prize', '普獎', 2])
  assert.deepEqual([admin.data.selectedPrizeId, admin.data.batch], ['p', 2])
  await until(() => readFile('settings').selectedPrizeId === 'p' && readFile('settings').batch === 2, '重抽設定存檔')

  stage.readsFail = false
  await until(() => stage.data.selectedPrizeId === 'p' && stage.data.records.length === 3, '大螢幕同步')
  assert.equal(stage.data.batch, 2, '大螢幕的本輪人數')
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '重抽 2 位')
  assert.ok(winnersUnique())
  assert.equal(readFile('voided').length, 2)
})

test('作廢並重抽 1 位後另外開了視窗或手機：本輪人數仍是 1；存檔的人數超過剩餘名額時才校正', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => admin.data.records.length === 5, '第一輪同步到管理端')
  const res = await admin.app.requestVoid([admin.data.records[0].id], { redraw: true })
  assert.equal(res.ok, true)
  await admin.app.cueRedraw(res.done)
  await until(() => readFile('settings').batch === 1 && stage.data.batch === 1, '重抽人數存檔並同步')

  const phone = await device('remote', '192.168.1.60')
  const second = await device('stage')
  assert.deepEqual([phone.data.batch, second.data.batch], [1, 1], '新開的頁面')
  await wait(300)
  assert.deepEqual([readFile('settings').batch, stage.data.batch], [1, 1], '存檔與原本的大螢幕')
  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '只重抽 1 位')

  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ prizes: [{ ...prizes[0], total: 8, maxDraw: 8 }], settings: { batch: 5 } }) })
  const late = await device('admin')
  assert.equal(late.data.batch, 3, '只剩 3 個名額')
  assert.equal(readFile('settings').batch, 3, '校正後寫回存檔')
})

test('只作廢目前獎項的記錄：本輪人數跟著退回的名額變，並同步到大螢幕', { timeout: 20000 }, async () => {
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ prizes: [{ id: 'q', name: '加碼獎', gift: '禮券', total: 2, maxDraw: 2 }, ...prizes], settings: { selectedPrizeId: 'q', batch: 2 } }) })
  const stage = await device('stage')
  await drawOnce(stage)
  await until(() => readFile('records').length === 2, '加碼獎抽完')
  const admin = await device('admin')
  assert.equal(admin.data.batch, 1, '名額已滿')

  const res = await admin.app.requestVoid(admin.data.records.map((r) => r.id))
  assert.equal(res.ok, true)
  assert.equal(admin.data.batch, 2, '退回 2 個名額')
  await until(() => readFile('settings').batch === 2, '本輪人數存檔')
  await until(() => stage.data.records.length === 0 && stage.data.batch === 2, '大螢幕同步')
})

test('作廢並重抽接力抽獎的記錄：那一場重新開啟，流程切回該環節', { timeout: 20000 }, async () => {
  const before = readFile('settings').flow
  const steps = [{ id: 'relay1', kind: 'relay', title: '加碼接力', slideAssetIds: [], prizeId: null, relay: { order: 'list', zone: null, prizeIds: ['r'] } }]
  await fetch(`${base}/api/state`, {
    method: 'PATCH',
    body: JSON.stringify({ prizes: [...prizes, { id: 'r', name: '接力獎', gift: '紅包', total: 2, maxDraw: 2 }], settings: { flow: { prizesLoaded: true, activeStepId: null, slideIndex: 0, steps } } }),
  })
  const relay = async (action, extra) => (await fetch(`${base}/api/relay`, { method: 'POST', body: JSON.stringify({ action, ...extra }) })).json()
  try {
    let view = await relay('enter', { stepId: 'relay1' })
    for (let i = 0; i < 40 && view.session?.step !== 'finished'; i++) view = await relay('press')
    assert.equal(view.session?.step, 'finished')
    const admin = await device('admin')
    await until(() => admin.data.records.length === 2, '管理端讀到接力的得主')

    const res = await admin.app.requestVoid([admin.data.records.at(-1).id], { redraw: true })
    assert.equal(res.ok, true)
    const cue = await admin.app.cueRedraw(res.done)
    assert.deepEqual([cue.kind, cue.title], ['relay', '加碼接力'])
    view = await (await fetch(`${base}/api/relay`)).json()
    assert.deepEqual([view.session.step, view.session.done, view.session.giftsLeft], ['order', 1, 1])
    assert.equal(readFile('settings').flow.activeStepId, 'relay1')
  } finally {
    await relay('end').catch(() => {})
    await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ settings: { flow: before } }) })
  }
})

test('作廢並重抽但名單裡已經沒有人可以抽：回報 0 位，不叫人按開始', { timeout: 20000 }, async () => {
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ people: people.slice(0, 5) }) })
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => admin.data.records.length === 5, '五個人全部中獎')

  const res = await admin.app.requestVoid([admin.data.records[0].id], { removePeople: true, redraw: true })
  assert.equal(res.ok, true)
  assert.equal(res.removedPeople, 1)
  const cue = await admin.app.cueRedraw(res.done)
  assert.deepEqual([cue.kind, cue.count], ['prize', 0])
})

test('作廢時連不到伺服器：說明結果不確定，不說成「沒有作廢」', { timeout: 20000 }, async () => {
  const stage = await device('stage')
  const admin = await device('admin')
  await drawOnce(stage)
  await until(() => admin.data.records.length === 5, '第一輪同步到管理端')
  admin.offline = true
  const res = await admin.app.requestVoid([admin.data.records[0].id])
  assert.equal(res.ok, false)
  assert.match(res.reason, /不確定/)
  assert.equal(readFile('records').length, 5)
  admin.offline = false
})

test('一輪抽完，各裝置的本輪人數都跟著剩餘名額：7 份、上限 5 位 → 5、2', { timeout: 20000 }, async () => {
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ prizes: [{ id: 'q', name: '加碼獎', gift: '禮券', total: 7, maxDraw: 7 }, ...prizes], settings: { selectedPrizeId: 'q', batch: 5 } }) })
  const stage = await device('stage')
  const admin = await device('admin')
  assert.deepEqual([stage.data.batch, admin.data.batch], [5, 5])

  await drawOnce(stage)
  await until(() => readFile('records').length === 5, '第一輪寫入')
  assert.equal(stage.data.batch, 2, '只剩 2 份')
  await until(() => readFile('settings').batch === 2 && admin.data.batch === 2, '管理端與存檔跟上')

  await drawOnce(admin)
  await until(() => readFile('records').length === 7, '第二輪只抽 2 位')
  assert.ok(winnersUnique())
})


test('流程停在還沒選獎項的抽獎環節時按開始：不抽上一個獎項，流程也不跳回去', { timeout: 20000 }, async () => {
  const before = readFile('settings').flow
  const first = prizes[0].id
  const steps = [
    { id: 's1', kind: 'lottery', title: '', slideAssetIds: [], prizeId: first },
    { id: 's2', kind: 'lottery', title: '待定的獎項', slideAssetIds: [], prizeId: null },
  ]
  await fetch(`${base}/api/state`, {
    method: 'PATCH',
    body: JSON.stringify({ settings: { selectedPrizeId: first, flow: { prizesLoaded: true, activeStepId: 's2', slideIndex: 0, steps } } }),
  })
  try {
    const admin = await device('admin')
    assert.equal(admin.data.flow.activeStepId, 's2')
    assert.equal(await admin.app.prepareDraw(), false)
    assert.equal(admin.data.flow.activeStepId, 's2')
    await wait(150)
    assert.equal(readFile('settings').flow.activeStepId, 's2')
  } finally {
    await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ settings: { flow: before } }) })
  }
})


test('改了獎項數量馬上按接力抽獎：存檔讓場次的版本號變了，這一下仍然算數', { timeout: 20000 }, async () => {
  const admin = await device('admin')
  const relay = () => admin.app.useRelay.getState()
  try {
    relayAction({ action: 'start', expect: relayView().version, order: 'relay', zone: null, prizeIds: ['p'] })
    relay().receive(relayView())
    assert.equal(relay().view.session.step, 'person')
    admin.data.savePrizes([{ ...prizes[0], total: 20, maxDraw: 20 }]) // 還沒存檔就按下去
    assert.equal(await relay().send('press'), true, '這一下要算數')
    assert.equal(relayView().session.step, 'rolling-person')
    assert.equal(readFile('prizes')[0].total, 20, '獎項的修改也存進去了')
  } finally {
    relayAction({ action: 'reset' })
  }
})
