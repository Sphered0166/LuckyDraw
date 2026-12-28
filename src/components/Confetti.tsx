import { useEffect, useRef } from 'react'
import { frameSteps, shouldPlayConfetti } from '../lib/confettiPlay'

export type ConfettiTier = 'normal' | 'first' | 'grand'

type Shape = 'foil' | 'dot' | 'star'

type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rot: number
  vr: number
  tilt: number
  vtilt: number
  color: string
  shape: Shape
  gravity: number
  drag: number
  birth: number
  ttl: number
  glow?: boolean
}

const GOLD_TONES = ['#f7e4c1', '#f3d9a5', '#e3c07a', '#c9a35d', '#fff6df', '#dcb877']
// 一等獎：以璀璨香檳金/鎏金為主
const FIRST_TONES = ['#fffbe8', '#ffe49e', '#ffcf6b', '#f2aa3c', '#ffefc2', '#ffd875']
// 特等獎：以盛典中國紅/緋紅為主，輔以赤金高光提亮
const GRAND_TONES = ['#ff3b4d', '#e51d36', '#ff6357', '#d1122a', '#ff9b7a', '#ffd57e']

const SPRITE_SIZE = 32
const spriteCache = new Map<string, HTMLCanvasElement>()

function getSprite(shape: 'star' | 'dot', color: string, glow: boolean): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const key = `${shape}|${color}|${glow ? 1 : 0}`
  const hit = spriteCache.get(key)
  if (hit) return hit

  const off = document.createElement('canvas')
  off.width = SPRITE_SIZE
  off.height = SPRITE_SIZE
  const sctx = off.getContext('2d')
  if (!sctx) return null

  const c = SPRITE_SIZE / 2
  sctx.translate(c, c)
  sctx.fillStyle = color

  if (shape === 'star') {
    const drawStarPath = (r: number) => {
      sctx.beginPath()
      sctx.moveTo(0, -r)
      sctx.quadraticCurveTo(0, 0, r, 0)
      sctx.quadraticCurveTo(0, 0, 0, r)
      sctx.quadraticCurveTo(0, 0, -r, 0)
      sctx.quadraticCurveTo(0, 0, 0, -r)
      sctx.closePath()
      sctx.fill()
    }
    if (glow) {
      sctx.globalAlpha = 0.28
      drawStarPath(14)
      sctx.globalAlpha = 1
    }
    drawStarPath(9.5)
  } else {
    if (glow) {
      sctx.globalAlpha = 0.28
      sctx.beginPath()
      sctx.arc(0, 0, 11, 0, Math.PI * 2)
      sctx.fill()
      sctx.globalAlpha = 1
    }
    sctx.beginPath()
    sctx.arc(0, 0, 6.5, 0, Math.PI * 2)
    sctx.fill()
  }

  spriteCache.set(key, off)
  return off
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function spawnCannon(
  list: Particle[],
  {
    count,
    x,
    y,
    spreadX,
    baseAngle,
    spreadAngle,
    minSpeed,
    maxSpeed,
    palette,
    starRatio,
    birth,
    ttl,
  }: {
    count: number
    x: number
    y: number
    spreadX: number
    baseAngle: number
    spreadAngle: number
    minSpeed: number
    maxSpeed: number
    palette: readonly string[]
    starRatio: number
    birth: number
    ttl: number
  },
) {
  for (let i = 0; i < count; i += 1) {
    const angle = baseAngle + (Math.random() - 0.5) * spreadAngle
    const speed = minSpeed + Math.random() * (maxSpeed - minSpeed)
    const r = Math.random()
    const shape: Shape = r < starRatio ? 'star' : r < 0.72 ? 'foil' : 'dot'
    list.push({
      x: x + (Math.random() - 0.5) * spreadX,
      y,
      vx: Math.cos(angle) * speed * (0.75 + Math.random() * 0.55),
      vy: Math.sin(angle) * speed * (0.85 + Math.random() * 0.45),
      size: shape === 'star' ? 5.5 + Math.random() * 5.5 : 4.5 + Math.random() * 7.5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.24,
      tilt: Math.random() * Math.PI * 2,
      vtilt: 0.12 + Math.random() * 0.16,
      color: pick(palette),
      shape,
      gravity: 0.27 + Math.random() * 0.08,
      drag: 0.991,
      birth,
      ttl,
      glow: shape === 'star',
    })
  }
}

function spawnFirework(
  list: Particle[],
  {
    count,
    cx,
    cy,
    palette,
    birth,
    ttl,
  }: {
    count: number
    cx: number
    cy: number
    palette: readonly string[]
    birth: number
    ttl: number
  },
) {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.16
    const ring = i % 3 === 0 ? 1.15 : 0.65 + Math.random() * 0.55
    const speed = (4.2 + Math.random() * 5.6) * ring
    const shape: Shape = i % 4 === 0 ? 'star' : i % 2 === 0 ? 'dot' : 'foil'
    list.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: shape === 'star' ? 6 + Math.random() * 4.5 : 3.5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.2,
      tilt: Math.random() * Math.PI * 2,
      vtilt: 0.14 + Math.random() * 0.12,
      color: pick(palette),
      shape,
      gravity: 0.11,
      drag: 0.972,
      birth,
      ttl,
      glow: true,
    })
  }
}

/**
 * 中獎灑金 / 禮炮 / 煙花特效
 * - 動畫未觸發或播完後自動隱藏畫布並釋放 GPU 紋理，保障底層 1080p60 影片恢復硬體疊加層；
 * - 使用離螢幕精靈圖快取 + 矩陣 setTransform，徹底消除逐幀路徑光柵化與狀態棧開銷。
 */
export function Confetti({
  fireKey,
  enabled,
  tier = 'normal',
  videoActive = false,
}: {
  fireKey: number
  enabled: boolean
  tier?: ConfettiTier
  videoActive?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number | null>(null)
  /** 上一次放的是第幾次揭曉：同一次不放第二遍 */
  const playedKeyRef = useRef(0)
  /*
    背景影片是否在播只影響這一發彩帶的密度與時間，放的當下讀一次即可。
    不能列進下面 effect 的相依：開始滾動、回到待機時它都會變，上一輪的彩帶就跟著重播。
  */
  const videoActiveRef = useRef(videoActive)
  videoActiveRef.current = videoActive

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const hideCanvas = () => {
      canvas.style.display = 'none'
      canvas.width = 1
      canvas.height = 1
    }

    const reducedMotion = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const play = shouldPlayConfetti({ fireKey, playedKey: playedKeyRef.current, enabled, reducedMotion })
    // 沒放也算看過：彩帶關著時的那次揭曉，不會等到之後開啟彩帶才補放
    playedKeyRef.current = fireKey
    if (!play) {
      hideCanvas()
      return
    }
    const videoActive = videoActiveRef.current

    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    canvas.style.display = 'block'

    // 有 1080p60 影片背景時進一步收窄禮炮畫布頻寬上限，消除合成器掉幀
    const maxCanvasWidth = videoActive ? 800 : 960
    const getScale = () => {
      const cw = Math.max(1, canvas.clientWidth)
      const raw = window.devicePixelRatio || 1
      return Math.max(0.45, Math.min(raw, maxCanvasWidth / cw, 1))
    }
    let dpr = getScale()

    const resize = () => {
      dpr = getScale()
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr))
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr))
    }
    resize()
    window.addEventListener('resize', resize)

    const W = canvas.clientWidth
    const H = canvas.clientHeight
    const densityScale = videoActive ? 0.62 : 1
    const baseCount = Math.round(Math.min(100, Math.max(54, W / 16)) * densityScale)
    const particles: Particle[] = []

    if (tier === 'grand') {
      const ttl = videoActive ? 2900 : 3800
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.7),
        x: W * 0.1,
        y: H + 8,
        spreadX: W * 0.12,
        baseAngle: -Math.PI * 0.34,
        spreadAngle: 0.62,
        minSpeed: 10,
        maxSpeed: 19,
        palette: GRAND_TONES,
        starRatio: 0.28,
        birth: 0,
        ttl,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.7),
        x: W * 0.9,
        y: H + 8,
        spreadX: W * 0.12,
        baseAngle: -Math.PI * 0.66,
        spreadAngle: 0.62,
        minSpeed: 10,
        maxSpeed: 19,
        palette: GRAND_TONES,
        starRatio: 0.28,
        birth: 0,
        ttl,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.55),
        x: W * 0.5,
        y: H + 10,
        spreadX: W * 0.35,
        baseAngle: -Math.PI / 2,
        spreadAngle: 1.15,
        minSpeed: 9,
        maxSpeed: 17,
        palette: GRAND_TONES,
        starRatio: 0.32,
        birth: 60,
        ttl,
      })
      spawnFirework(particles, {
        count: Math.round(56 * densityScale),
        cx: W * 0.25,
        cy: H * 0.27,
        palette: GRAND_TONES,
        birth: 360,
        ttl: videoActive ? 1900 : 2400,
      })
      spawnFirework(particles, {
        count: Math.round(56 * densityScale),
        cx: W * 0.75,
        cy: H * 0.24,
        palette: GRAND_TONES,
        birth: 760,
        ttl: videoActive ? 1900 : 2400,
      })
      const rainCount = Math.round(44 * densityScale)
      for (let i = 0; i < rainCount; i += 1) {
        const isStar = i % 2 === 0
        particles.push({
          x: Math.random() * W,
          y: -12 - Math.random() * 40,
          vx: (Math.random() - 0.5) * 1.4,
          vy: 1.8 + Math.random() * 2.4,
          size: isStar ? 7 + Math.random() * 5 : 5 + Math.random() * 6,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.12,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 0.08 + Math.random() * 0.1,
          color: pick(GRAND_TONES),
          shape: isStar ? 'star' : 'foil',
          gravity: 0.04,
          drag: 0.996,
          birth: 900 + Math.random() * 350,
          ttl: videoActive ? 2100 : 3200,
          glow: isStar,
        })
      }
    } else if (tier === 'first') {
      const ttl = videoActive ? 2400 : 3500
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.74),
        x: W * 0.14,
        y: H + 8,
        spreadX: W * 0.14,
        baseAngle: -Math.PI * 0.36,
        spreadAngle: 0.65,
        minSpeed: 9,
        maxSpeed: 17,
        palette: FIRST_TONES,
        starRatio: 0.22,
        birth: 0,
        ttl,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.74),
        x: W * 0.86,
        y: H + 8,
        spreadX: W * 0.14,
        baseAngle: -Math.PI * 0.64,
        spreadAngle: 0.65,
        minSpeed: 9,
        maxSpeed: 17,
        palette: FIRST_TONES,
        starRatio: 0.22,
        birth: 0,
        ttl,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.4),
        x: W * 0.5,
        y: H + 10,
        spreadX: W * 0.3,
        baseAngle: -Math.PI / 2,
        spreadAngle: 1.1,
        minSpeed: 8,
        maxSpeed: 15,
        palette: FIRST_TONES,
        starRatio: 0.28,
        birth: 360,
        ttl: videoActive ? 2200 : 3200,
      })
    } else {
      spawnCannon(particles, {
        count: baseCount,
        x: W * 0.5,
        y: H + 10,
        spreadX: W * 0.55,
        baseAngle: -Math.PI / 2,
        spreadAngle: 1.5,
        minSpeed: 6,
        maxSpeed: 17,
        palette: GOLD_TONES,
        starRatio: 0.08,
        birth: 0,
        ttl: 3400,
      })
    }

    let start = 0
    const totalDuration =
      tier === 'grand'
        ? (videoActive ? 3200 : 4800)
        : tier === 'first'
          ? (videoActive ? 2600 : 3800)
          : 3400

    let last = 0
    const frame = (now: number) => {
      if (start === 0) start = now
      const k = frameSteps(now, last)
      last = now
      const elapsed = now - start
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      let pendingOrAlive = 0
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i]
        if (elapsed < p.birth) {
          pendingOrAlive++
          continue
        }
        const age = elapsed - p.birth
        const life = Math.max(0, 1 - age / p.ttl)
        if (life <= 0 || p.y > H + 50) continue

        const drag = p.drag ** k
        p.vy = (p.vy + p.gravity * k) * drag
        p.vx *= drag
        p.x += p.vx * k
        p.y += p.vy * k
        p.rot += p.vr * k
        p.tilt += p.vtilt * k
        pendingOrAlive++

        const alpha = life < 0.3 ? life / 0.3 : 1
        const cos = Math.cos(p.rot) * dpr
        const sin = Math.sin(p.rot) * dpr
        ctx.globalAlpha = alpha
        ctx.setTransform(cos, sin, -sin, cos, p.x * dpr, p.y * dpr)

        if (p.shape === 'foil') {
          const flip = Math.max(0.22, Math.abs(Math.cos(p.tilt)))
          ctx.fillStyle = p.color
          ctx.fillRect(-p.size * 0.5, -p.size * 0.34 * flip, p.size, p.size * 0.68 * flip)
        } else {
          const sprite = getSprite(p.shape, p.color, Boolean(p.glow))
          if (sprite) {
            const drawDim = p.size * 2.2
            ctx.drawImage(sprite, -drawDim * 0.5, -drawDim * 0.5, drawDim, drawDim)
          }
        }
      }

      if (pendingOrAlive > 0 && elapsed < totalDuration) {
        rafRef.current = requestAnimationFrame(frame)
      } else {
        rafRef.current = null
        hideCanvas()
      }
    }

    rafRef.current = requestAnimationFrame(frame)

    return () => {
      window.removeEventListener('resize', resize)
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      hideCanvas()
    }
  }, [fireKey, enabled, tier])

  return <canvas ref={canvasRef} className="confetti-canvas" style={{ display: 'none' }} aria-hidden="true" />
}
