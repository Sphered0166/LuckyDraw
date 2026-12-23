/**
 * Electron 桌面版自動更新控制器（本版已停用，electron/main.js 不會載入本檔；重新啟用需另外安裝 electron-updater）：
 * - 打包後的 Windows NSIS 應用驅動 electron-updater（支援增量 blockmap 下載、SHA512 驗證與重啟安裝）。
 * - 預設不自動下載（避免現場演出/弱網環境後台佔滿頻寬），發現新版本僅在管理後台溫和提示，絕不打斷大螢幕。
 * - MSIX / Microsoft Store 版自動禁用應用內更新（由商店託管）；開發未打包態降級為只讀版本檢測。
 */

import {
  DEFAULT_RELEASES_URL,
  buildReleaseTagUrl,
  createInitialUpdaterState,
  createWebUpdaterController,
  fetchOfficialReleaseMeta,
  formatReleaseNotes,
  formatUpdaterError,
  normalizeVersion,
} from '../server/updater.js'

export function detectDesktopUpdateMode({
  isPackaged = false,
  windowsStore = Boolean(process.windowsStore),
  execPath = process.execPath || '',
  env = process.env,
} = {}) {
  if (windowsStore || env?.LUCKY_NIGHT_MSIX === '1' || /\\WindowsApps\\/i.test(String(execPath))) {
    return 'msix'
  }
  if (!isPackaged) {
    return 'unpackaged'
  }
  return 'desktop'
}

export function createAppUpdater({
  app,
  autoUpdater = null,
  dialog = null,
  shell = null,
  openAdmin = null,
  prepareForInstall = null,
  onStateChange = () => {},
  fetchImpl = globalThis.fetch,
  siteUrl = '',
  env = process.env,
  startupDelayMs = 10_000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  const currentVersion = normalizeVersion(app?.getVersion?.() || '0.0.0')
  const mode = detectDesktopUpdateMode({
    isPackaged: Boolean(app?.isPackaged),
    windowsStore: Boolean(process.windowsStore),
    execPath: process.execPath,
    env,
  })

  const openExternalUrl = async (url) => {
    const target = url || DEFAULT_RELEASES_URL
    if (shell?.openExternal) {
      await shell.openExternal(target)
      return { opened: true, url: target }
    }
    return { opened: false, url: target }
  }

  /* ---------------- MSIX 商店版：交由 Microsoft Store 更新 ---------------- */
  if (mode === 'msix') {
    const state = createInitialUpdaterState({
      currentVersion,
      supported: false,
      canCheck: false,
      mode: 'msix',
      status: 'unsupported',
    })
    onStateChange(state)
    return {
      getState: () => state,
      scheduleStartupCheck: () => {},
      dispose: () => {},
      checkForUpdates: async () => state,
      checkFromMenu: async () => {
        if (dialog?.showMessageBox) {
          await dialog.showMessageBox({
            type: 'info',
            title: '軟體更新',
            message: `目前版本 v${currentVersion}`,
            detail: '目前為 Microsoft Store（MSIX）版本，系統會透過 Microsoft Store 自動管理更新。',
            buttons: ['知道了'],
          })
        }
        return state
      },
      downloadUpdate: async () => {
        throw new Error('Microsoft Store 版本由商店自動管理更新，無需手動下載安裝檔')
      },
      installUpdate: async () => {
        throw new Error('Microsoft Store 版本由商店自動管理更新')
      },
      openReleases: () => openExternalUrl(state.releaseUrl),
    }
  }

  /* ---------------- 開發未打包態：只讀檢測 GitHub Releases ---------------- */
  if (mode === 'unpackaged' || !autoUpdater) {
    const webController = createWebUpdaterController({
      currentVersion,
      mode: 'unpackaged',
      siteUrl,
      fetchImpl,
      onStateChange,
    })
    return {
      ...webController,
      scheduleStartupCheck: () => {},
      dispose: () => {},
      openReleases: () => openExternalUrl(webController.getState().releaseUrl),
      async checkFromMenu() {
        const next = await webController.checkForUpdates({ silent: false })
        if (!dialog?.showMessageBox) return next
        if (next.status === 'available') {
          const { response } = await dialog.showMessageBox({
            type: 'info',
            title: '發現新版本',
            message: `發現新版本 v${next.latestVersion}（目前 v${currentVersion}）`,
            detail: '目前為原始碼開發執行模式，不支援應用內自動安裝。可前往 GitHub Releases 檢視並下載安裝檔。',
            buttons: ['前往 Releases', '稍後再說'],
            defaultId: 0,
            cancelId: 1,
          })
          if (response === 0) await openExternalUrl(next.releaseUrl)
        } else if (next.status === 'not-available') {
          await dialog.showMessageBox({
            type: 'info',
            title: '檢查更新',
            message: '目前已是最新版本',
            detail: `目前版本：v${currentVersion}`,
            buttons: ['知道了'],
          })
        } else if (next.status === 'error') {
          const { response } = await dialog.showMessageBox({
            type: 'warning',
            title: '檢查更新失敗',
            message: '未能取得最新版本資訊',
            detail: next.error || '請檢查網路後重試。',
            buttons: ['開啟發布頁', '關閉'],
            defaultId: 1,
            cancelId: 1,
          })
          if (response === 0) await openExternalUrl(next.releaseUrl)
        }
        return next
      },
    }
  }

  /* ---------------- 正式打包桌面版：electron-updater 完整鏈路 ---------------- */
  let state = createInitialUpdaterState({
    currentVersion,
    supported: true,
    canCheck: true,
    mode: 'desktop',
    status: 'idle',
  })

  let pendingCheck = null
  let pendingDownload = null
  let currentCheckSilent = false
  let startupTimer = null
  let installing = false

  const emit = (patch) => {
    state = { ...state, ...patch }
    onStateChange(state)
    return state
  }

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.disableWebInstaller = true

  const onChecking = () => {
    emit({ status: 'checking', error: null })
  }

  const enrichReleaseNotes = (targetVersion) => {
    if (!targetVersion || state.releaseNotes || typeof fetchImpl !== 'function') return
    void fetchOfficialReleaseMeta({ siteUrl, fetchImpl, currentVersion, timeoutMs: 5000 }).then((meta) => {
      if (!meta || meta.version !== targetVersion) return
      if (state.latestVersion !== targetVersion) return
      const patch = {}
      if (!state.releaseNotes && meta.releaseNotes) patch.releaseNotes = meta.releaseNotes
      if (meta.releaseName && (!state.releaseName || state.releaseName === `v${targetVersion}`)) {
        patch.releaseName = meta.releaseName
      }
      if (Object.keys(patch).length > 0) emit(patch)
    })
  }

  const onUpdateAvailable = (info) => {
    const latestVersion = normalizeVersion(info?.version || '')
    emit({
      status: 'available',
      latestVersion: latestVersion || null,
      releaseName: info?.releaseName || (latestVersion ? `v${latestVersion}` : null),
      releaseNotes: formatReleaseNotes(info?.releaseNotes),
      releaseDate: info?.releaseDate || null,
      releaseUrl: buildReleaseTagUrl(latestVersion, siteUrl),
      progress: null,
      checkedAt: Date.now(),
      error: null,
      willInstallOnQuit: false,
    })
    enrichReleaseNotes(latestVersion)
  }

  const onUpdateNotAvailable = (info) => {
    const latestVersion = normalizeVersion(info?.version || currentVersion)
    emit({
      status: 'not-available',
      latestVersion,
      releaseName: info?.releaseName || null,
      releaseNotes: null,
      releaseDate: info?.releaseDate || null,
      releaseUrl: buildReleaseTagUrl('', siteUrl),
      progress: null,
      checkedAt: Date.now(),
      error: null,
      willInstallOnQuit: false,
    })
  }

  const onDownloadProgress = (progress) => {
    emit({
      status: 'downloading',
      progress: {
        percent: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
        transferred: Number(progress?.transferred) || 0,
        total: Number(progress?.total) || 0,
        bytesPerSecond: Number(progress?.bytesPerSecond) || 0,
      },
      error: null,
    })
  }

  const onUpdateDownloaded = (info) => {
    const latestVersion = normalizeVersion(info?.version || state.latestVersion || '')
    emit({
      status: 'downloaded',
      latestVersion: latestVersion || state.latestVersion,
      releaseName: info?.releaseName || state.releaseName,
      releaseNotes: formatReleaseNotes(info?.releaseNotes) || state.releaseNotes,
      releaseDate: info?.releaseDate || state.releaseDate,
      releaseUrl: buildReleaseTagUrl(latestVersion || state.latestVersion, siteUrl),
      progress: state.progress
        ? { ...state.progress, percent: 100, transferred: state.progress.total || state.progress.transferred }
        : { percent: 100, transferred: 0, total: 0, bytesPerSecond: 0 },
      error: null,
      willInstallOnQuit: true,
    })
  }

  const onError = (err) => {
    // 啟動靜默檢查遇到離線或 GitHub 不可達時靜默退回空閒態，不在後台報紅干擾現場
    if (currentCheckSilent && state.status === 'checking') {
      emit({ status: 'idle', error: null })
      return
    }
    emit({
      status: 'error',
      progress: null,
      checkedAt: state.checkedAt || Date.now(),
      error: formatUpdaterError(err),
    })
  }

  autoUpdater.on('checking-for-update', onChecking)
  autoUpdater.on('update-available', onUpdateAvailable)
  autoUpdater.on('update-not-available', onUpdateNotAvailable)
  autoUpdater.on('download-progress', onDownloadProgress)
  autoUpdater.on('update-downloaded', onUpdateDownloaded)
  autoUpdater.on('error', onError)

  const checkForUpdates = async ({ silent = false } = {}) => {
    if (state.status === 'downloading' || state.status === 'downloaded') {
      return state
    }
    if (pendingCheck) return pendingCheck
    currentCheckSilent = Boolean(silent)
    pendingCheck = (async () => {
      try {
        await autoUpdater.checkForUpdates()
      } catch (err) {
        // electron-updater 在部分錯誤路徑下既會觸發 error 事件也會 reject，此處備援避免未捕獲異常
        if (state.status !== 'error' && state.status !== 'idle') {
          onError(err)
        }
      } finally {
        currentCheckSilent = false
        pendingCheck = null
      }
      return state
    })()
    return pendingCheck
  }

  const downloadUpdate = async () => {
    if (state.status === 'downloaded') return state
    if (pendingDownload) return state
    if (state.status !== 'available' && state.status !== 'error') {
      const checked = await checkForUpdates({ silent: false })
      if (checked.status !== 'available') return checked
    }
    emit({
      status: 'downloading',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
      error: null,
    })
    pendingDownload = Promise.resolve()
      .then(() => autoUpdater.downloadUpdate())
      .catch((err) => {
        if (state.status !== 'error') onError(err)
      })
      .finally(() => {
        pendingDownload = null
      })
    return state
  }

  const installUpdate = async () => {
    if (state.status !== 'downloaded') {
      throw new Error('更新包尚未下載完成，無法立即安裝')
    }
    if (installing) return { ok: true, installing: true }
    installing = true
    // 延後一個 tick 讓 HTTP 響應先返回管理後台，再釋放內嵌服務與 PowerPoint 並執行重啟安裝
    setTimeoutImpl(() => {
      Promise.resolve(prepareForInstall?.())
        .catch(() => {})
        .finally(() => {
          autoUpdater.quitAndInstall(false, true)
        })
    }, 150)
    return { ok: true, installing: true }
  }

  const checkFromMenu = async () => {
    if (state.status === 'downloaded') {
      if (dialog?.showMessageBox) {
        const { response } = await dialog.showMessageBox({
          type: 'info',
          title: '新版本已準備就緒',
          message: `v${state.latestVersion} 已下載完成`,
          detail: '點選「立即重啟並更新」將關閉目前視窗並啟動安裝程式；全部名單、獎項與中獎資料都會完整保留。',
          buttons: ['立即重啟並更新', '稍後退出時更新'],
          defaultId: 0,
          cancelId: 1,
        })
        if (response === 0) await installUpdate()
      }
      return state
    }

    if (state.status === 'downloading') {
      openAdmin?.()
      return state
    }

    const next = await checkForUpdates({ silent: false })
    if (!dialog?.showMessageBox) return next

    if (next.status === 'available') {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: '發現新版本',
        message: `發現新版本 v${next.latestVersion}（目前 v${currentVersion}）`,
        detail: next.releaseNotes
          ? `${next.releaseNotes.slice(0, 320)}${next.releaseNotes.length > 320 ? '…' : ''}`
          : '可以在後台下載更新，下載期間不影響繼續使用。',
        buttons: ['開始後台下載', '檢視詳情', '稍後再說'],
        defaultId: 0,
        cancelId: 2,
      })
      if (response === 0) {
        openAdmin?.()
        await downloadUpdate()
      } else if (response === 1) {
        openAdmin?.()
      }
    } else if (next.status === 'not-available') {
      await dialog.showMessageBox({
        type: 'info',
        title: '檢查更新',
        message: '目前已是最新版本',
        detail: `目前版本：v${currentVersion}`,
        buttons: ['知道了'],
      })
    } else if (next.status === 'error') {
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: '檢查更新失敗',
        message: '未能檢查到更新',
        detail: next.error || '請檢查網路連線後重試。',
        buttons: ['開啟發布頁', '關閉'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response === 0) await openExternalUrl(next.releaseUrl)
    }
    return next
  }

  const scheduleStartupCheck = () => {
    if (env?.LUCKY_NIGHT_DISABLE_AUTO_UPDATE === '1') return
    if (startupTimer) clearTimeoutImpl(startupTimer)
    startupTimer = setTimeoutImpl(() => {
      startupTimer = null
      void checkForUpdates({ silent: true })
    }, startupDelayMs)
  }

  const dispose = () => {
    if (startupTimer) {
      clearTimeoutImpl(startupTimer)
      startupTimer = null
    }
    autoUpdater.removeListener?.('checking-for-update', onChecking)
    autoUpdater.removeListener?.('update-available', onUpdateAvailable)
    autoUpdater.removeListener?.('update-not-available', onUpdateNotAvailable)
    autoUpdater.removeListener?.('download-progress', onDownloadProgress)
    autoUpdater.removeListener?.('update-downloaded', onUpdateDownloaded)
    autoUpdater.removeListener?.('error', onError)
  }

  onStateChange(state)

  return {
    getState: () => state,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    checkFromMenu,
    openReleases: () => openExternalUrl(state.releaseUrl),
    scheduleStartupCheck,
    dispose,
  }
}
