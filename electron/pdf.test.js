import test from 'node:test'
import assert from 'node:assert/strict'
import { createPdfRenderer } from './pdf.js'

/** 假的 BrowserWindow：記下建立時的設定、載入的網址與列印選項 */
function fakeElectron({ load = async () => {}, print = async () => Buffer.from('%PDF-1.7') } = {}) {
  const windows = []
  class BrowserWindow {
    constructor(options) {
      this.options = options
      this.destroyed = false
      this.loaded = []
      this.webContents = {
        printed: [],
        printToPDF: (options) => {
          this.webContents.printed.push(options)
          return print()
        },
        setWindowOpenHandler: (handler) => { this.openHandler = handler },
        on: (name, handler) => { this.handlers = { ...this.handlers, [name]: handler } },
      }
      windows.push(this)
    }
    loadURL(url) {
      this.loaded.push(url)
      return load()
    }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true }
  }
  return { BrowserWindow, windows }
}

test('開一個看不見、不能執行 script 的視窗載入列印頁，輸出 A4 的 PDF，完成後關掉視窗', async () => {
  const { BrowserWindow, windows } = fakeElectron()
  const render = createPdfRenderer({ BrowserWindow, getUrl: () => 'http://127.0.0.1:5273/api/report/print' })
  const pdf = await render()
  assert.ok(Buffer.isBuffer(pdf))
  assert.equal(pdf.toString(), '%PDF-1.7')
  const [win] = windows
  assert.equal(win.options.show, false)
  assert.deepEqual(
    [win.options.webPreferences.javascript, win.options.webPreferences.sandbox, win.options.webPreferences.nodeIntegration, win.options.webPreferences.contextIsolation],
    [false, true, false, true],
  )
  assert.deepEqual(win.loaded, ['http://127.0.0.1:5273/api/report/print'])
  assert.equal(win.webContents.printed[0].pageSize, 'A4')
  assert.equal(win.webContents.printed[0].printBackground, true)
  assert.equal(win.destroyed, true)
})

test('列印用的視窗不能開新視窗，也不能跳到別的網址', async () => {
  const { BrowserWindow, windows } = fakeElectron()
  await createPdfRenderer({ BrowserWindow, getUrl: () => 'http://127.0.0.1:1/api/report/print' })()
  const [win] = windows
  assert.deepEqual(win.openHandler({ url: 'https://example.com' }), { action: 'deny' })
  const event = { prevented: false, preventDefault() { this.prevented = true } }
  win.handlers['will-navigate'](event, 'https://example.com')
  assert.equal(event.prevented, true)
})

test('頁面載入失敗或列印失敗：錯誤往外丟，視窗照樣關掉', async () => {
  const failLoad = fakeElectron({ load: async () => { throw new Error('ERR_CONNECTION_REFUSED') } })
  await assert.rejects(createPdfRenderer({ BrowserWindow: failLoad.BrowserWindow, getUrl: () => 'http://x' })(), /ERR_CONNECTION_REFUSED/)
  assert.equal(failLoad.windows[0].destroyed, true)

  const failPrint = fakeElectron({ print: async () => { throw new Error('print failed') } })
  await assert.rejects(createPdfRenderer({ BrowserWindow: failPrint.BrowserWindow, getUrl: () => 'http://x' })(), /print failed/)
  assert.equal(failPrint.windows[0].destroyed, true)
})

test('頁面一直載入不完：超過時間就放棄並關掉視窗，不會留著看不見的視窗', async () => {
  const stuck = fakeElectron({ load: () => new Promise(() => {}) })
  const render = createPdfRenderer({ BrowserWindow: stuck.BrowserWindow, getUrl: () => 'http://x', timeoutMs: 30 })
  await assert.rejects(render(), /逾時/)
  assert.equal(stuck.windows[0].destroyed, true)
})

test('可以指定要轉哪一個版本：給手機的版本載入不含作廢記錄的頁面', async () => {
  const { BrowserWindow, windows } = fakeElectron()
  const render = createPdfRenderer({ BrowserWindow, getUrl: (shared) => `http://127.0.0.1:1/api/report/print${shared ? '?scope=shared' : ''}` })
  await render({ shared: true })
  await render({ shared: false })
  await render()
  assert.deepEqual(windows.map((win) => win.loaded[0]), [
    'http://127.0.0.1:1/api/report/print?scope=shared',
    'http://127.0.0.1:1/api/report/print',
    'http://127.0.0.1:1/api/report/print',
  ])
})

test('伺服器還沒準備好（沒有網址）：直接報錯，不開視窗', async () => {
  const { BrowserWindow, windows } = fakeElectron()
  await assert.rejects(createPdfRenderer({ BrowserWindow, getUrl: () => '' })(), /尚未/)
  assert.equal(windows.length, 0)
})
