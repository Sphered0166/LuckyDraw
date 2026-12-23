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

/** 一台裝置：獨立的 JS 環境，可以斷線（offline）或讓收到的事件延後（asleep） */
async function device(role) {
  const d = { offline: false, asleep: false, queue: [], source: null }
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
        const res = await fetch(base + url, { signal: this.abort.signal })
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
    location: { search: '', hash: '', origin: base },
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
    fetch: (url, init) => (d.offline ? Promise.reject(new TypeError('offline')) : fetch(base + url, init)),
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
