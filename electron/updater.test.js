import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createAppUpdater, detectDesktopUpdateMode } from './updater.js'

class FakeAutoUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = false
  allowPrerelease = true
  disableWebInstaller = false
  calls = []

  async checkForUpdates() {
    this.calls.push(['checkForUpdates'])
    this.emit('checking-for-update')
    return { updateInfo: { version: '1.6.0' } }
  }

  async downloadUpdate() {
    this.calls.push(['downloadUpdate'])
    this.emit('download-progress', { percent: 42.5, transferred: 425, total: 1000, bytesPerSecond: 120 })
    this.emit('update-downloaded', { version: '1.6.0', releaseName: 'v1.6.0' })
    return []
  }

  quitAndInstall(isSilent, isForceRunAfter) {
    this.calls.push(['quitAndInstall', isSilent, isForceRunAfter])
  }
}

test('detectDesktopUpdateMode distinguishes desktop, unpackaged, and MSIX environments', () => {
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: false, execPath: 'C:\\Program Files\\LuckyNight\\LuckyNight.exe', env: {} }), 'desktop')
  assert.equal(detectDesktopUpdateMode({ isPackaged: false, windowsStore: false, execPath: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe', env: {} }), 'unpackaged')
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: true, execPath: 'C:\\app\\LuckyNight.exe', env: {} }), 'msix')
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: false, execPath: 'C:\\Program Files\\WindowsApps\\Senke.MaxPrice\\LuckyNight.exe', env: {} }), 'msix')
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: false, execPath: 'C:\\app\\LuckyNight.exe', env: { LUCKY_NIGHT_MSIX: '1' } }), 'msix')
})

test('desktop updater drives check -> available -> download -> downloaded -> prepareForInstall -> quitAndInstall', async () => {
  const autoUpdater = new FakeAutoUpdater()
  const states = []
  const order = []
  const timers = []

  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    autoUpdater,
    onStateChange: (s) => states.push(s),
    prepareForInstall: async () => { order.push('prepare') },
    setTimeoutImpl: (fn) => { timers.push(fn); return timers.length },
    clearTimeoutImpl: () => {},
  })

  assert.equal(autoUpdater.autoDownload, false)
  assert.equal(autoUpdater.autoInstallOnAppQuit, true)
  assert.equal(autoUpdater.allowPrerelease, false)
  assert.equal(autoUpdater.disableWebInstaller, true)
  assert.equal(updater.getState().supported, true)
  assert.equal(updater.getState().mode, 'desktop')

  await updater.checkForUpdates({ silent: false })
  autoUpdater.emit('update-available', {
    version: '1.6.0',
    releaseName: 'v1.6.0 - 自動更新',
    releaseNotes: '<p>新增自動更新</p><ul><li>支援增量下載</li></ul>',
    releaseDate: '2026-12-16T08:00:00.000Z',
  })

  assert.equal(updater.getState().status, 'available')
  assert.equal(updater.getState().latestVersion, '1.6.0')
  assert.match(updater.getState().releaseNotes, /新增自動更新/)
  assert.match(updater.getState().releaseNotes, /- 支援增量下載/)

  await updater.downloadUpdate()
  // 等待微任務鏈路完成下載事件派發
  await new Promise((r) => setImmediate(r))

  assert.equal(updater.getState().status, 'downloaded')
  assert.equal(updater.getState().willInstallOnQuit, true)
  assert.equal(updater.getState().progress.percent, 100)
  assert.ok(states.some((s) => s.status === 'downloading' && s.progress?.percent === 42.5))

  const res = await updater.installUpdate()
  assert.equal(res.ok, true)
  assert.equal(timers.length, 1)
  timers[0]()
  await new Promise((r) => setImmediate(r))

  assert.deepEqual(order, ['prepare'])
  assert.deepEqual(autoUpdater.calls.at(-1), ['quitAndInstall', false, true])

  updater.dispose()
})

test('silent startup check swallows network errors without polluting UI state, while manual check reports error', async () => {
  const autoUpdater = new FakeAutoUpdater()
  autoUpdater.checkForUpdates = async () => {
    autoUpdater.emit('checking-for-update')
    const err = new Error('getaddrinfo ENOTFOUND github.com')
    autoUpdater.emit('error', err)
    throw err
  }

  const scheduled = []
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    autoUpdater,
    env: {},
    setTimeoutImpl: (fn) => { scheduled.push(fn); return scheduled.length },
    clearTimeoutImpl: () => {},
  })

  updater.scheduleStartupCheck()
  assert.equal(scheduled.length, 1)
  scheduled[0]()
  await new Promise((r) => setImmediate(r))
  assert.equal(updater.getState().status, 'idle')
  assert.equal(updater.getState().error, null)

  const manual = await updater.checkForUpdates({ silent: false })
  assert.equal(manual.status, 'error')
  assert.match(manual.error, /無法連線更新伺服器/)

  updater.dispose()
})

test('generic updater enriches releaseNotes from official release.json when latest.yml omits notes', async () => {
  const autoUpdater = new FakeAutoUpdater()
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.4' },
    autoUpdater,
    siteUrl: 'https://draw.example.com',
    fetchImpl: async (url) => {
      assert.match(String(url), /^https:\/\/draw\.example\.com\/release\.json\?/)
      return {
        ok: true,
        json: async () => ({
          version: '1.5.5',
          name: 'v1.5.5 正式版',
          notes: '## 新特性\n- 國內高速更新',
          releaseDate: '2026-12-16T10:00:00Z',
        }),
      }
    },
  })

  autoUpdater.emit('update-available', {
    version: '1.5.5',
    releaseDate: '2026-12-16T10:00:00Z',
  })
  await new Promise((r) => setImmediate(r))
  assert.equal(updater.getState().releaseName, 'v1.5.5 正式版')
  assert.match(updater.getState().releaseNotes, /國內高速更新/)
  assert.equal(updater.getState().releaseUrl, 'https://draw.example.com/#release-notes')
  updater.dispose()
})

test('沒有設定下載網站時，桌面版不另外連線，連結指向本專案的發布頁', async () => {
  const autoUpdater = new FakeAutoUpdater()
  const requests = []
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.4' },
    autoUpdater,
    // 這裡丟出的錯誤會被吞掉，所以改成記下來再檢查
    fetchImpl: async (url) => {
      requests.push(String(url))
      return { ok: false }
    },
  })

  autoUpdater.emit('update-available', { version: '1.5.5' })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(requests, [])
  assert.match(updater.getState().releaseUrl, /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\/v1\.5\.5$/)
  assert.equal(/likeasuka|RootinTu/i.test(updater.getState().releaseUrl), false)

  autoUpdater.emit('update-not-available', { version: '1.5.4' })
  assert.match(updater.getState().releaseUrl, /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases$/)
  assert.equal(/likeasuka|RootinTu/i.test(updater.getState().releaseUrl), false)
  updater.dispose()
})

test('LUCKY_NIGHT_DISABLE_AUTO_UPDATE=1 disables startup check scheduling', () => {
  const autoUpdater = new FakeAutoUpdater()
  let scheduled = 0
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    autoUpdater,
    env: { LUCKY_NIGHT_DISABLE_AUTO_UPDATE: '1' },
    setTimeoutImpl: () => { scheduled += 1; return 1 },
  })
  updater.scheduleStartupCheck()
  assert.equal(scheduled, 0)
  updater.dispose()
})

test('MSIX mode marks auto-update as unsupported and rejects manual download/install', async () => {
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    env: { LUCKY_NIGHT_MSIX: '1' },
  })
  assert.equal(updater.getState().mode, 'msix')
  assert.equal(updater.getState().status, 'unsupported')
  assert.equal(updater.getState().supported, false)
  assert.equal(updater.getState().canCheck, false)
  await assert.rejects(() => updater.downloadUpdate(), /Microsoft Store/)
  await assert.rejects(() => updater.installUpdate(), /Microsoft Store/)
})

test('unpackaged desktop mode falls back to read-only check preferring official site', async () => {
  const updater = createAppUpdater({
    app: { isPackaged: false, getVersion: () => '1.5.3' },
    siteUrl: 'https://draw.example.com',
    fetchImpl: async (url) => {
      if (String(url).includes('draw.example.com')) {
        return {
          ok: true,
          json: async () => ({
            version: '1.5.5',
            name: 'v1.5.5 - 官方引導站與直連更新',
            notes: '## 新特性\n- 官方直連高速更新',
            releaseDate: '2026-12-16T09:00:00Z',
            siteUrl: 'https://draw.example.com',
          }),
        }
      }
      throw new Error('unexpected fallback')
    },
  })
  assert.equal(updater.getState().mode, 'unpackaged')
  assert.equal(updater.getState().supported, false)
  assert.equal(updater.getState().canCheck, true)

  const state = await updater.checkForUpdates({ silent: false })
  assert.equal(state.status, 'available')
  assert.equal(state.latestVersion, '1.5.5')
  assert.equal(state.releaseUrl, 'https://draw.example.com')
})
