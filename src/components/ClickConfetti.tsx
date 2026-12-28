import { useEffect, useRef } from 'react'
import { frameSteps } from '../lib/confettiPlay'

type PopParticle = {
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
  shape: 'foil' | 'star' | 'dot'
  birth: number
  ttl: number
}

const PALETTE = ['#ffe6a8', '#f5c86b', '#ff4d61', '#ff8266', '#fff8e6', '#e3b868', '#ff6b9d']
const MAX_PARTICLES = 180

function drawStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.quadraticCurveTo(0, 0, r, 0)
  ctx.quadraticCurveTo(0, 0, 0, r)
  ctx.quadraticCurveTo(0, 0, -r, 0)
  ctx.quadraticCurveTo(0, 0, 0, -r)
  ctx.closePath()
  ctx.fill()
}

/**
 * 全域點選禮炮動效：點選應用任意位置即刻在指標炮口處噴射綵帶與星花。
 * 閒置時完全隱藏畫布並釋放 GPU 合成層紋理（display: none + 1×1），避免常駐壓在 1080p60 影片上方破壞硬體疊加層。
 */
export function ClickConfetti() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const particles: PopParticle[] = []
    let rafId: number | null = null
    let scale = 1
    let active = false

    const syncCanvasSize = () => {
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      const targetScale = Math.min(window.devicePixelRatio || 1, 960 / w, 1)
      scale = Math.max(0.5, targetScale)
      canvas.width = Math.max(1, Math.floor(w * scale))
      canvas.height = Math.max(1, Math.floor(h * scale))
    }

    const showCanvas = () => {
      if (active) return
      active = true
      canvas.style.display = 'block'
      syncCanvasSize()
    }

    const hideCanvas = () => {
      active = false
      canvas.style.display = 'none'
      canvas.width = 1
      canvas.height = 1
    }

    hideCanvas()

    const onResize = () => {
      if (active) syncCanvasSize()
    }
    window.addEventListener('resize', onResize)

    let last = 0
    const tick = (now: number) => {
      const k = frameSteps(now, last)
      last = now
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      let writeIdx = 0
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        const age = now - p.birth
        const life = 1 - age / p.ttl
        if (life <= 0) continue

        p.vy = (p.vy + 0.24 * k) * 0.975 ** k
        p.vx *= 0.965 ** k
        p.x += p.vx * k
        p.y += p.vy * k
        p.rot += p.vr * k
        p.tilt += p.vtilt * k

        particles[writeIdx++] = p

        const cos = Math.cos(p.rot) * scale
        const sin = Math.sin(p.rot) * scale
        ctx.globalAlpha = life < 0.35 ? life / 0.35 : 1
        ctx.setTransform(cos, sin, -sin, cos, p.x * scale, p.y * scale)
        ctx.fillStyle = p.color
        if (p.shape === 'star') {
          drawStar(ctx, p.size * 0.78)
        } else if (p.shape === 'dot') {
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2)
          ctx.fill()
        } else {
          const flip = Math.max(0.24, Math.abs(Math.cos(p.tilt)))
          ctx.fillRect(-p.size / 2, (-p.size * 0.34) * flip, p.size, p.size * 0.68 * flip)
        }
      }
      particles.length = writeIdx

      if (particles.length > 0) {
        rafId = requestAnimationFrame(tick)
      } else {
        rafId = null
        last = 0
        hideCanvas()
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      const now = performance.now()
      const burst = 22
      if (particles.length + burst > MAX_PARTICLES) {
        particles.splice(0, particles.length + burst - MAX_PARTICLES)
      }
      for (let i = 0; i < burst; i++) {
        const wide = i < 16
        const angle = wide
          ? -Math.PI * 0.72 + (Math.random() - 0.5) * 1.45
          : Math.random() * Math.PI * 2
        const speed = wide ? 3.8 + Math.random() * 6.8 : 2.0 + Math.random() * 3.8
        const r = Math.random()
        particles.push({
          x: e.clientX,
          y: e.clientY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.2,
          size: r < 0.25 ? 6 + Math.random() * 4 : 4.5 + Math.random() * 5.5,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.28,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 0.12 + Math.random() * 0.14,
          color: PALETTE[(Math.random() * PALETTE.length) | 0],
          shape: r < 0.24 ? 'star' : r < 0.76 ? 'foil' : 'dot',
          birth: now,
          ttl: 650 + Math.random() * 380,
        })
      }
      showCanvas()
      if (rafId === null) {
        rafId = requestAnimationFrame(tick)
      }
    }

    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointerdown', onPointerDown)
      if (rafId !== null) cancelAnimationFrame(rafId)
      hideCanvas()
    }
  }, [])

  return <canvas ref={canvasRef} className="click-confetti-canvas" style={{ display: 'none' }} aria-hidden="true" />
}
