/** 投影切換只調整既有視窗層級，自動播放控制不搶操作員鍵盤焦點。 */
export function createDisplayWindows(createWindow, appName) {
  let stage = null
  let admin = null
  let slides = null
  let htmlFullscreen = false
  let showingPresentation = false
  let showingSlides = false
  let restoreFullscreen = false

  const alive = (win) => win && !win.isDestroyed()

  const syncStageFullscreen = (fullscreen, exitHtml = false) => {
    if (!alive(stage)) return
    const flag = fullscreen ? 'true' : 'false'
    const cleanup = exitHtml
      ? ';if(document.fullscreenElement){document.exitFullscreen().catch(()=>{})}'
      : ''
    // 同步視窗全螢幕狀態到頁面根節點，使 F11 / PPT 切回抽獎時的全螢幕與 F 鍵 HTML 全螢幕保持一致的純淨大螢幕樣式。
    stage.webContents?.executeJavaScript?.(
      `document.documentElement.toggleAttribute('data-stage-fullscreen', ${flag})${cleanup}`,
    )?.catch?.(() => {})
  }

  const updateStageLayer = (fullscreenOverride, { exitHtml = false } = {}) => {
    if (!alive(stage)) return
    // Electron 44 在 Windows 觸發 enter/leave-full-screen 瞬間，isFullScreen() 尚未更新，優先使用事件明確狀態。
    const fullscreen = typeof fullscreenOverride === 'boolean'
      ? fullscreenOverride
      : (htmlFullscreen || stage.isFullScreen())
    stage.setAlwaysOnTop(!showingPresentation && fullscreen, 'screen-saver')
    stage.flashFrame(false)
    syncStageFullscreen(fullscreen, exitHtml)
  }

  const reveal = (win, activate) => {
    if (activate) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else {
      if (!win.isVisible() || win.isMinimized()) win.showInactive()
      win.moveTop()
    }
    win.flashFrame(false)
  }

  const backgroundStage = () => {
    if (!alive(stage)) return
    restoreFullscreen = restoreFullscreen || htmlFullscreen || stage.isFullScreen()
    stage.setAlwaysOnTop(false)
    stage.flashFrame(false)
    stage.hide()
  }

  const backgroundSlides = () => {
    if (!alive(slides)) return
    slides.setAlwaysOnTop(false)
    slides.flashFrame(false)
    slides.hide()
  }

  const openStage = ({ activate = true, fullscreen = false } = {}) => {
    showingPresentation = false
    showingSlides = false
    if (fullscreen) restoreFullscreen = true
    backgroundSlides()
    if (alive(admin)) admin.setAlwaysOnTop(false)
    if (alive(stage)) {
      // Windows 下對隱藏視窗呼叫 setFullScreen(true) 可能在 showInactive 後失效，先顯窗再置全螢幕並置頂。
      reveal(stage, activate)
      let enteredFullscreen = false
      if (restoreFullscreen && !htmlFullscreen && !stage.isFullScreen()) {
        stage.setFullScreen(true)
        enteredFullscreen = true
      }
      updateStageLayer(enteredFullscreen ? true : undefined)
      if (!activate) stage.moveTop()
      return stage
    }
    stage = createWindow('/#/stage', { activate, fullscreen: restoreFullscreen })
    const win = stage
    htmlFullscreen = false
    win.webContents.on('enter-html-full-screen', () => { htmlFullscreen = true; updateStageLayer(true) })
    win.webContents.on('leave-html-full-screen', () => {
      htmlFullscreen = false
      if (!showingPresentation && win.isVisible()) restoreFullscreen = false
      updateStageLayer(false)
    })
    win.webContents.on('did-finish-load', () => syncStageFullscreen(htmlFullscreen || win.isFullScreen()))
    win.webContents.on('before-input-event', (event, input) => {
      // 視窗處於原生全螢幕（非 HTML 全螢幕）時，按 F 鍵直接退出全螢幕，避免再次觸發 requestFullscreen 導致退不出。
      if (
        input?.type === 'keyDown'
        && !input.isAutoRepeat
        && !input.control
        && !input.alt
        && !input.meta
        && String(input.key || '').toLowerCase() === 'f'
        && win.isFullScreen()
        && !htmlFullscreen
      ) {
        event.preventDefault()
        restoreFullscreen = false
        win.setFullScreen(false)
        updateStageLayer(false, { exitHtml: true })
      }
    })
    win.on('enter-full-screen', () => updateStageLayer(true))
    win.on('leave-full-screen', () => {
      htmlFullscreen = false
      if (!showingPresentation && win.isVisible()) restoreFullscreen = false
      updateStageLayer(false, { exitHtml: true })
    })
    win.on('ready-to-show', () => {
      if (showingPresentation) {
        backgroundStage()
      } else {
        let enteredFullscreen = false
        if (restoreFullscreen && !htmlFullscreen && !win.isFullScreen()) {
          win.setFullScreen(true)
          enteredFullscreen = true
        }
        updateStageLayer(enteredFullscreen ? true : undefined)
      }
    })
    win.on('closed', () => { if (stage === win) { stage = null; htmlFullscreen = false; restoreFullscreen = false } })
    return win
  }

  const openSlides = () => {
    showingPresentation = true
    showingSlides = true
    if (alive(admin)) admin.setAlwaysOnTop(false)
    const show = () => {
      if (!showingSlides || !alive(slides)) return
      slides.setAlwaysOnTop(true, 'screen-saver')
      reveal(slides, false)
      backgroundStage()
    }
    if (alive(slides)) { show(); return slides }
    const bounds = alive(stage) ? stage.getBounds() : {}
    slides = createWindow('/#/presentation', { ...bounds, activate: false, fullscreen: true, title: `投影片放映 · ${appName}` })
    const win = slides
    win.on('ready-to-show', () => { if (showingSlides) show(); else backgroundSlides() })
    win.on('closed', () => { if (slides === win) slides = null })
    return win
  }

  const openAdmin = () => {
    // 使用者主動開啟控制台時允許它蓋過全螢幕投影，單螢幕電腦也能回到後台操作。
    if (alive(stage)) stage.setAlwaysOnTop(false)
    if (alive(admin)) {
      admin.setAlwaysOnTop(true, 'screen-saver')
      reveal(admin, true)
      admin.moveTop()
      return admin
    }
    admin = createWindow('/#/admin', { width: 1280, height: 820, title: `管理後台 · ${appName}` })
    const win = admin
    win.on('focus', () => {
      if (alive(stage)) stage.setAlwaysOnTop(false)
      win.setAlwaysOnTop(true, 'screen-saver')
    })
    win.on('blur', () => { if (alive(win)) win.setAlwaysOnTop(false) })
    win.on('closed', () => { if (admin === win) admin = null })
    return win
  }

  const setPresentationTarget = (target) => {
    if (target === 'presentation') {
      showingPresentation = true
      showingSlides = false
      if (alive(admin)) admin.setAlwaysOnTop(false)
      backgroundSlides()
      backgroundStage()
    } else if (target === 'slides') {
      openSlides()
    } else {
      // 僅在從全螢幕 PPT / 投影片放映切回抽獎大螢幕時自動進入純淨全螢幕；
      // 若目前已在抽獎大螢幕視窗化操作（如直接點“開始抽獎”），尊重目前視窗態，不強制拉全螢幕。
      const fromPresentation = showingPresentation
      openStage({ activate: false, fullscreen: fromPresentation })
    }
  }

  return { openStage, openAdmin, openSlides, setPresentationTarget }
}
