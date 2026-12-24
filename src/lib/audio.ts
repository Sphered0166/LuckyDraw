import type { SfxKey } from '../store/types'

/**
 * 音效引擎
 * 內建音效全部用 Web Audio 即時合成 —— 不引入任何 mp3 資源，
 * 好處是離線可用、體積極小、隨時可調參數。背景音樂則支援使用者上傳本地檔案。
 */

let ctx: AudioContext | null = null

function audioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!ctx) ctx = new Ctor()
  return ctx
}

/** 瀏覽器要求音訊必須由使用者互動解鎖 */
export function unlockAudio() {
  const c = audioCtx()
  if (c && c.state === 'suspended') void c.resume()
}

/** 一段簡單的包絡音，起音快、衰減柔，避免爆音 */
function tone(
  c: AudioContext,
  dest: AudioNode,
  opts: {
    freq: number
    start: number
    duration: number
    type?: OscillatorType
    gain?: number
    sweepTo?: number
  },
) {
  const { freq, start, duration, type = 'sine', gain = 0.5, sweepTo } = opts
  const osc = c.createOscillator()
  const amp = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  if (sweepTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, sweepTo), start + duration)

  const peak = Math.max(0.0001, gain)
  amp.gain.setValueAtTime(0.0001, start)
  amp.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.015, duration * 0.2))
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  osc.connect(amp)
  amp.connect(dest)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

/** 一段白噪聲，用於鼓點/沙錘質感 */
function noiseBurst(c: AudioContext, dest: AudioNode, start: number, duration: number, gain = 0.3) {
  const frames = Math.floor(c.sampleRate * duration)
  const buffer = c.createBuffer(1, frames, c.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames)
  const src = c.createBufferSource()
  src.buffer = buffer
  const amp = c.createGain()
  amp.gain.value = gain
  const filter = c.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = 2400
  src.connect(filter)
  filter.connect(amp)
  amp.connect(dest)
  src.start(start)
}

export const SFX_LABELS: Record<SfxKey, string> = {
  none: '靜音',
  tick: '滴答',
  chime: '清脆鈴',
  drumroll: '鼓點',
  fanfare: '號角',
  bell: '鈴聲',
}

/** 播放一次內建音效 */
export function playSfx(key: SfxKey, volume = 0.7) {
  if (key === 'none' || volume <= 0) return
  const c = audioCtx()
  if (!c) return
  if (c.state === 'suspended') void c.resume()

  const master = c.createGain()
  master.gain.value = Math.max(0, Math.min(1, volume))
  master.connect(c.destination)

  const t0 = c.currentTime + 0.01

  switch (key) {
    case 'tick':
      // 滾動時的短促點選聲
      tone(c, master, { freq: 1500, start: t0, duration: 0.035, type: 'square', gain: 0.12 })
      break

    case 'chime':
      tone(c, master, { freq: 1320, start: t0, duration: 0.35, type: 'sine', gain: 0.35 })
      tone(c, master, { freq: 1980, start: t0 + 0.02, duration: 0.3, type: 'sine', gain: 0.18 })
      break

    case 'drumroll':
      for (let i = 0; i < 14; i++) {
        const t = t0 + i * 0.055
        tone(c, master, { freq: 120 - i, start: t, duration: 0.06, type: 'triangle', gain: 0.22 })
        if (i % 3 === 0) noiseBurst(c, master, t, 0.05, 0.12)
      }
      break

    case 'fanfare': {
      // 上行大三和絃琶音 + 尾音鋪滿
      const notes = [523.25, 659.25, 783.99, 1046.5]
      notes.forEach((f, i) => {
        tone(c, master, { freq: f, start: t0 + i * 0.09, duration: 0.5, type: 'triangle', gain: 0.3 })
      })
      ;[1046.5, 1318.5, 1568].forEach((f) => {
        tone(c, master, { freq: f, start: t0 + 0.42, duration: 1.3, type: 'triangle', gain: 0.22 })
      })
      noiseBurst(c, master, t0, 0.25, 0.14)
      break
    }

    case 'bell':
      tone(c, master, { freq: 880, start: t0, duration: 1.1, type: 'sine', gain: 0.32 })
      tone(c, master, { freq: 1174.7, start: t0, duration: 0.9, type: 'sine', gain: 0.14 })
      tone(c, master, { freq: 1760, start: t0, duration: 0.6, type: 'sine', gain: 0.08 })
      break
  }
}

/* ------------------------------------------------------------------ */
/* 背景音樂播放器                                                       */
/* ------------------------------------------------------------------ */

export class BgmPlayer {
  private el: HTMLAudioElement | null = null
  private objectUrl: string | null = null

  /** 裝載一個音訊 Blob 並（可選）立即播放 */
  async load(blob: Blob, opts: { volume: number; loop: boolean; play: boolean }) {
    this.stop()
    this.objectUrl = URL.createObjectURL(blob)
    const el = new Audio(this.objectUrl)
    el.volume = clamp01(opts.volume)
    el.loop = opts.loop
    this.el = el
    if (opts.play) {
      try {
        await el.play()
        return true
      } catch {
        // 自動播放被瀏覽器攔截，等一次使用者互動
        return false
      }
    }
    return false
  }

  /**
   * 直接以 URL 裝載（後端提供 /api/assets/xxx 時用這條路徑，省掉一次 Blob 中轉）。
   * play 傳 'keep' 代表「原本在播就接著播新的，原本沒播就不播」，播放中換一首時使用。
   */
  async loadUrl(url: string, opts: { volume: number; loop: boolean; play: boolean | 'keep' }) {
    const play = opts.play === 'keep' ? !this.paused : opts.play
    this.stop()
    const el = new Audio(url)
    el.preload = 'auto'
    el.volume = clamp01(opts.volume)
    el.loop = opts.loop
    this.el = el
    if (play) {
      try {
        await el.play()
        return true
      } catch {
        return false
      }
    }
    return false
  }

  async play(): Promise<boolean> {
    if (!this.el) return false
    try {
      await this.el.play()
      return true
    } catch {
      return false
    }
  }

  pause() {
    this.el?.pause()
  }

  toggle(): boolean {
    if (!this.el) return false
    if (this.el.paused) {
      void this.el.play()
      return true
    }
    this.el.pause()
    return false
  }

  setVolume(v: number) {
    if (this.el) this.el.volume = clamp01(v)
  }

  setLoop(loop: boolean) {
    if (this.el) this.el.loop = loop
  }

  get paused() {
    return this.el ? this.el.paused : true
  }

  get ready() {
    return !!this.el
  }

  stop() {
    if (this.el) {
      this.el.pause()
      this.el.src = ''
      this.el = null
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl)
      this.objectUrl = null
    }
  }
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))
}
