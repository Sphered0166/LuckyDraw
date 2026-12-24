import { useCallback, useEffect, useRef, useState } from 'react'
import { BgmPlayer, unlockAudio } from '../lib/audio'
import { resolveAssetUrl } from '../lib/assets'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'

type BgmApi = {
  /** 瀏覽器攔截了自動播放，需要使用者點一下 */
  blocked: boolean
  playing: boolean
  /** 資源已就緒 */
  ready: boolean
  play: () => void
  pause: () => void
  toggle: () => void
}

/**
 * 背景音樂控制器（只在大螢幕頁面掛載）
 * - 音訊檔案存在 IndexedDB，按 assetId 讀取
 * - 自動播放被攔截時返回 blocked=true，由頁面渲染一個「點選開啟音效」遮罩
 * - 監聽管理端傳送的 bgm 指令，實現遠端播放/暫停
 */
export function useBgm(suspended = false): BgmApi {
  const bgmEnabled = useStore((s) => s.audio.bgmEnabled)
  const bgmAssetId = useStore((s) => s.audio.bgmAssetId)
  const bgmVolume = useStore((s) => s.audio.bgmVolume)
  const bgmLoop = useStore((s) => s.audio.bgmLoop)
  const bgmAutoplay = useStore((s) => s.audio.bgmAutoplay)
  const setBgmPlaying = useLive((s) => s.setBgmPlaying)

  const playerRef = useRef<BgmPlayer | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)

  const active = bgmEnabled && !!bgmAssetId && !suspended

  const getPlayer = useCallback(() => {
    if (!playerRef.current) playerRef.current = new BgmPlayer()
    return playerRef.current
  }, [])

  const tryPlay = useCallback(async () => {
    if (!active) {
      setPlaying(false)
      setBlocked(false)
      setBgmPlaying(false)
      return false
    }
    unlockAudio()
    const ok = await getPlayer().play()
    setPlaying(ok)
    setBlocked(!ok)
    setBgmPlaying(ok)
    return ok
  }, [active, getPlayer, setBgmPlaying])

  const pause = useCallback(() => {
    getPlayer().pause()
    setPlaying(false)
    setBgmPlaying(false)
  }, [getPlayer, setBgmPlaying])

  const toggle = useCallback(() => {
    unlockAudio()
    if (playing) pause()
    else void tryPlay()
  }, [playing, pause, tryPlay])

  /* 裝載音訊資源 —— 只在開關或資源變化時重新讀取 */
  useEffect(() => {
    const player = getPlayer()
    let cancelled = false

    if (!active) {
      player.stop()
      setReady(false)
      setPlaying(false)
      setBlocked(false)
      setBgmPlaying(false)
      return
    }

    void (async () => {
      const url = await resolveAssetUrl(bgmAssetId)
      if (cancelled) return
      if (!url) {
        // 新的檔案讀不到：停掉上一首，按鈕也要如實顯示沒在播
        player.stop()
        setReady(false)
        setPlaying(false)
        setBgmPlaying(false)
        return
      }
      // 播放中換了一首：新的接著播；原本沒在播就只載入，由下面的自動播放決定
      const wasPlaying = !player.paused
      const resumed = await player.loadUrl(url, { volume: bgmVolume, loop: bgmLoop, play: 'keep' })
      if (cancelled) return
      setReady(true)
      if (!wasPlaying) return
      setPlaying(resumed)
      setBlocked(!resumed)
      setBgmPlaying(resumed)
    })()

    return () => {
      cancelled = true
    }
    // 音量/循環/自動播放的變化在下面的獨立 effect 中同步，避免重複載入檔案
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bgmAssetId, getPlayer, setBgmPlaying, tryPlay])

  /*
   * 自動播放開關必須真正控制待機音樂：
   * - 開啟：資源就緒後自動嘗試播放；
   * - 關閉：立即停下自動播放，但仍可透過大螢幕按鈕或管理端手動開啟。
   */
  useEffect(() => {
    if (!ready || !active) return
    if (bgmAutoplay) void tryPlay()
    else pause()
  }, [active, bgmAutoplay, ready, tryPlay, pause])

  /* 參數同步 */
  useEffect(() => {
    const player = getPlayer()
    player.setVolume(bgmVolume)
    player.setLoop(bgmLoop)
  }, [bgmVolume, bgmLoop, getPlayer])

  /* 首次使用者互動解鎖音訊（瀏覽器策略要求） */
  useEffect(() => {
    if (!active || !bgmAutoplay) return
    const onGesture = () => {
      void tryPlay()
    }
    window.addEventListener('pointerdown', onGesture, { once: true })
    window.addEventListener('keydown', onGesture, { once: true })
    return () => {
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
    }
  }, [active, bgmAutoplay, tryPlay])

  /* 響應管理端傳送的遠端指令 */
  useEffect(() => {
    const onCmd = (e: Event) => {
      const detail = (e as CustomEvent<'play' | 'pause' | 'toggle'>).detail
      if (detail === 'play') void tryPlay()
      else if (detail === 'pause') pause()
      else toggle()
    }
    window.addEventListener('lucky-night:bgm', onCmd as EventListener)
    return () => window.removeEventListener('lucky-night:bgm', onCmd as EventListener)
  }, [tryPlay, pause, toggle])

  /* 元件解除安裝時停掉，避免切走路由還在放歌 */
  useEffect(() => {
    return () => {
      playerRef.current?.stop()
      playerRef.current = null
    }
  }, [])

  return {
    blocked: blocked && active,
    playing,
    ready,
    play: () => void tryPlay(),
    pause,
    toggle,
  }
}
