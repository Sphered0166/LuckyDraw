import { app, BrowserWindow, Menu, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDisplayWindows } from './display-windows.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_NAME = '星耀之夜抽獎系統'

let server = null
let baseUrl = ''
let closePresentations = null
let quitting = false
let cleanupPromise = null
const displayWindows = createDisplayWindows(createWindow, APP_NAME)

app.setName(APP_NAME)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) app.quit()

function isInternalUrl(url) {
  return !!baseUrl && url.startsWith(baseUrl)
}

function createWindow(route = '/#/stage', options = {}) {
  const win = new BrowserWindow({
    width: options.width ?? 1440,
    height: options.height ?? 900,
    x: options.x,
    y: options.y,
    fullscreen: options.fullscreen ?? false,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: options.title ?? APP_NAME,
    backgroundColor: '#120818',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternalUrl(url)) {
      const hash = new URL(url).hash || '#/stage'
      if (hash.startsWith('#/admin')) displayWindows.openAdmin()
      else if (hash.startsWith('#/presentation')) displayWindows.openSlides()
      else if (hash.startsWith('#/remote')) void shell.openExternal(url)
      else displayWindows.openStage()
    } else {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return
    event.preventDefault()
    void shell.openExternal(url)
  })

  win.once('ready-to-show', () => {
    if (options.activate === false) { win.showInactive(); win.moveTop() }
    else win.show()
    win.flashFrame(false)
  })
  void win.loadURL(`${baseUrl}${route}`)
  return win
}

function installMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: '視窗',
      submenu: [
        {
          label: '開啟抽獎大螢幕',
          accelerator: 'Ctrl+1',
          click: () => displayWindows.openStage(),
        },
        {
          label: '開啟管理後台',
          accelerator: 'Ctrl+2',
          click: () => displayWindows.openAdmin(),
        },
        { type: 'separator' },
        {
          label: '開啟資料目錄',
          click: () => void shell.openPath(process.env.LUCKY_NIGHT_DATA_DIR),
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '顯示',
      submenu: [
        { role: 'reload', label: '重新整理', accelerator: 'Ctrl+R' },
        { role: 'togglefullscreen', label: '切換全螢幕', accelerator: 'F11' },
        { role: 'toggleDevTools', label: '開發者工具', accelerator: 'Ctrl+Shift+I', visible: !app.isPackaged },
      ],
    },
    {
      label: '說明',
      submenu: [
        {
          label: `目前版本 v${app.getVersion()}`,
          enabled: false,
        },
      ],
    },
  ])
  Menu.setApplicationMenu(menu)
}

async function startEmbeddedServer(startServer) {
  const candidates = [
    { port: 5273, host: '0.0.0.0' },
    { port: 0, host: '0.0.0.0' },
    { port: 0, host: '127.0.0.1' },
  ]
  let lastError = null
  for (const options of candidates) {
    try {
      return await startServer(options)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function releaseResourcesBeforeQuit() {
  quitting = true
  server?.close()
  server = null
  if (!closePresentations) return Promise.resolve()
  if (cleanupPromise) return cleanupPromise
  // 關閉本應用持有的 PPT；PowerPoint 忙時最多等 8 秒，仍允許退出桌面版。
  cleanupPromise = new Promise((resolve) => {
    const deadline = setTimeout(resolve, 8000)
    void closePresentations().catch(() => {}).finally(() => {
      clearTimeout(deadline)
      resolve()
    })
  })
  return cleanupPromise
}

async function boot() {
  process.env.LUCKY_NIGHT_DATA_DIR = path.join(app.getPath('userData'), 'data')
  const { startServer } = await import('../server/index.js')
  const {
    setPresentationFocusHandler,
    stopPresentations,
  } = await import('../server/api.js')
  closePresentations = stopPresentations
  setPresentationFocusHandler((target) => {
    if (!quitting) displayWindows.setPresentationTarget(target)
  })
  const started = await startEmbeddedServer(startServer)
  server = started.server
  baseUrl = `http://127.0.0.1:${started.port}`

  installMenu()
  displayWindows.openStage()
}

app.on('second-instance', () => {
  if (baseUrl) displayWindows.openStage()
})

app.whenReady().then(() => singleInstance ? boot() : undefined).catch((error) => {
  console.error('桌面版啟動失敗：', error)
  app.quit()
})

app.on('window-all-closed', () => app.quit())

app.on('before-quit', (event) => {
  if (!quitting && closePresentations) {
    event.preventDefault()
    void releaseResourcesBeforeQuit().finally(() => app.quit())
    return
  }
  server?.close()
  server = null
})
