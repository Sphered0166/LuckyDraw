import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createDisplayWindows } from './display-windows.js'

class TestWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    scripts: [],
    executeJavaScript(code) {
      this.scripts.push(code)
      return Promise.resolve()
    },
  })
  visible = true
  minimized = false
  fullscreen = false
  destroyed = false
  topmost = false
  calls = []
  isDestroyed() { return this.destroyed }
  isVisible() { return this.visible }
  isMinimized() { return this.minimized }
  isFullScreen() { return this.fullscreen }
  setAlwaysOnTop(flag) { this.topmost = flag; this.calls.push(['topmost', flag]) }
  flashFrame(flag) { this.calls.push(['flash', flag]) }
  show() { this.visible = true; this.calls.push(['show']) }
  showInactive() { this.visible = true; this.minimized = false; this.calls.push(['showInactive']) }
  focus() { this.calls.push(['focus']) }
  restore() { this.minimized = false; this.calls.push(['restore']) }
  moveTop() { this.calls.push(['moveTop']) }
  hide() { this.visible = false; this.calls.push(['hide']) }
  setFullScreen(flag) { this.fullscreen = flag; this.calls.push(['fullscreen', flag]) }
  getBounds() { return { x: 1920, y: 0, width: 1920, height: 1080 } }
}

function setup() {
  const created = []
  const windows = createDisplayWindows((route, options) => {
    const win = new TestWindow()
    created.push({ route, options, win })
    return win
  }, 'Lottery')
  return { windows, created }
}

test('stage/admin links and menu entries reuse their existing windows', () => {
  const { windows, created } = setup()
  const stage = windows.openStage()
  const admin = windows.openAdmin()
  for (let i = 0; i < 31; i++) {
    assert.equal(windows.openStage(), stage)
    assert.equal(windows.openAdmin(), admin)
  }
  assert.equal(created.length, 2)
})

test('31 PPT/lottery switches preserve fullscreen without creating or activating windows', () => {
  const { windows, created } = setup()
  const stage = windows.openStage()
  const admin = windows.openAdmin()
  stage.fullscreen = true
  stage.emit('enter-full-screen')
  stage.calls = []
  admin.calls = []

  for (let i = 0; i < 31; i++) {
    windows.setPresentationTarget('presentation')
    assert.equal(stage.topmost, false)
    assert.equal(stage.visible, false)
    windows.setPresentationTarget('stage')
    assert.equal(stage.visible, true)
    assert.equal(stage.topmost, true)
    assert.equal(stage.fullscreen, true)
  }
  assert.equal(created.length, 2)
  assert.equal(stage.calls.some(([action]) => action === 'focus' || action === 'show' || action === 'restore'), false)
  assert.equal(stage.calls.some(([action, flag]) => action === 'flash' && flag === true), false)
  assert.equal(admin.calls.every(([action, flag]) => action === 'topmost' && flag === false), true)
})

test('HTML fullscreen also restores the stage layer after PowerPoint', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  stage.webContents.emit('enter-html-full-screen')
  assert.equal(stage.topmost, true)
  windows.setPresentationTarget('presentation')
  assert.equal(stage.topmost, false)
  windows.setPresentationTarget('stage')
  assert.equal(stage.topmost, true)
  stage.webContents.emit('leave-html-full-screen')
  assert.equal(stage.topmost, false)
})

test('returning to a minimized stage reveals it without a focus request', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  stage.minimized = true
  stage.visible = false
  stage.calls = []
  windows.setPresentationTarget('stage')
  assert.equal(stage.minimized, false)
  assert.equal(stage.visible, true)
  assert.equal(stage.calls.some(([action]) => action === 'focus' || action === 'restore'), false)
})

test('explicitly opening admin allows control above the fullscreen stage on a single display', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  const admin = windows.openAdmin()
  stage.fullscreen = true
  windows.setPresentationTarget('stage')
  assert.equal(stage.topmost, true)
  windows.openAdmin()
  assert.equal(stage.topmost, false)
  assert.equal(admin.topmost, true)
  admin.emit('blur')
  assert.equal(admin.topmost, false)
})

test('fallback slides and lottery keep separate reusable windows and native PPT takes the foreground', () => {
  const { windows, created } = setup()
  const stage = windows.openStage()
  windows.openAdmin()
  stage.fullscreen = true
  windows.setPresentationTarget('slides')
  const fallback = created.find(({ route }) => route === '/#/presentation')
  assert.equal(fallback.options.x, 1920)
  fallback.win.emit('ready-to-show')
  assert.equal(stage.visible, false)
  assert.equal(fallback.win.visible, true)
  windows.setPresentationTarget('presentation')
  assert.equal(stage.visible, false)
  assert.equal(fallback.win.visible, false)
  windows.setPresentationTarget('stage')
  assert.equal(stage.visible, true)
  assert.equal(stage.fullscreen, true)
  for (let i = 0; i < 31; i++) {
    windows.setPresentationTarget('slides')
    assert.equal(fallback.win.visible, true)
    assert.equal(stage.visible, false)
    windows.setPresentationTarget('stage')
    assert.equal(fallback.win.visible, false)
    assert.equal(stage.visible, true)
  }
  assert.equal(created.length, 3)
})

test('lottery fullscreen is restored if Chromium leaves HTML fullscreen while its window is hidden', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  stage.webContents.emit('enter-html-full-screen')
  windows.setPresentationTarget('presentation')
  stage.webContents.emit('leave-html-full-screen')
  windows.setPresentationTarget('stage')
  assert.equal(stage.fullscreen, true)
  assert.equal(stage.topmost, true)
  assert.equal(stage.visible, true)
})

test('switching to lottery stage enters fullscreen even when stage started windowed', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  assert.equal(stage.fullscreen, false)

  windows.setPresentationTarget('presentation')
  assert.equal(stage.visible, false)

  stage.calls = []
  windows.setPresentationTarget('stage')
  assert.equal(stage.visible, true)
  assert.equal(stage.fullscreen, true)
  assert.equal(stage.topmost, true)

  // 必須先顯示視窗再進入全螢幕，避免 Windows 隱藏態 setFullScreen 失效
  const showIdx = stage.calls.findIndex(([action]) => action === 'showInactive')
  const fsIdx = stage.calls.findIndex(([action, flag]) => action === 'fullscreen' && flag === true)
  assert.ok(showIdx >= 0 && fsIdx > showIdx)
})

test('recreating a closed stage window for lottery target opens directly in fullscreen', () => {
  const { windows, created } = setup()
  const firstStage = windows.openStage()
  windows.setPresentationTarget('presentation')
  firstStage.destroyed = true
  firstStage.emit('closed')

  windows.setPresentationTarget('stage')
  const recreated = created.at(-1)
  assert.equal(recreated.route, '/#/stage')
  assert.equal(recreated.options.fullscreen, true)
  assert.equal(recreated.options.activate, false)
})

test('clicking draw while already on windowed stage does not force fullscreen', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  assert.equal(stage.fullscreen, false)

  // 未處於 PPT 放映時直接點抽獎（觸發 setDisplayTarget('stage')）應保持目前視窗大小
  stage.calls = []
  windows.setPresentationTarget('stage')
  assert.equal(stage.fullscreen, false)
  assert.equal(stage.topmost, false)
  assert.equal(stage.calls.some(([action, flag]) => action === 'fullscreen' && flag === true), false)
})

test('window fullscreen syncs data-stage-fullscreen attribute and F key exits native fullscreen cleanly', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  stage.webContents.scripts = []

  windows.setPresentationTarget('presentation')
  windows.setPresentationTarget('stage')
  assert.equal(stage.fullscreen, true)
  assert.match(stage.webContents.scripts.at(-1), /data-stage-fullscreen', true/)

  // 在原生全螢幕下按 F 鍵直接退出全螢幕並移除純淨全螢幕屬性
  let prevented = false
  stage.webContents.emit(
    'before-input-event',
    { preventDefault: () => { prevented = true } },
    { type: 'keyDown', key: 'f', isAutoRepeat: false, control: false, alt: false, meta: false },
  )
  assert.equal(prevented, true)
  assert.equal(stage.fullscreen, false)
  stage.emit('leave-full-screen')
  assert.match(stage.webContents.scripts.at(-1), /data-stage-fullscreen', false/)
})

test('leave-full-screen clears fullscreen style and topmost even when isFullScreen() lags as true (Electron 44)', () => {
  const { windows } = setup()
  const stage = windows.openStage()
  stage.fullscreen = false
  // 模擬 Electron 44：enter-full-screen 觸發瞬間 isFullScreen() 仍為 false
  stage.emit('enter-full-screen')
  assert.equal(stage.topmost, true)
  assert.match(stage.webContents.scripts.at(-1), /data-stage-fullscreen', true/)

  // 模擬 Electron 44：leave-full-screen 觸發瞬間 isFullScreen() 仍滯後為 true
  stage.fullscreen = true
  stage.emit('leave-full-screen')
  assert.equal(stage.topmost, false)
  assert.match(stage.webContents.scripts.at(-1), /data-stage-fullscreen', false/)
  assert.match(stage.webContents.scripts.at(-1), /exitFullscreen/)
})
