/**
 * 使用本地 Electron（Chromium Canvas + WebCodecs VideoEncoder 離線逐幀 60fps VP9 編碼）
 * 生成零掉幀、真 60fps、1920x1080 全高畫質內建獎項特效影片：
 *   - public/effects/first-intro.webm  一等獎 · 璀璨金色開獎片頭（2.5s @ 60fps）
 *   - public/effects/first-bg.webm     一等獎 · 鎏金星河動態背景（6.0s @ 60fps 無縫循環）
 *   - public/effects/grand-intro.webm  特等獎 · 鴻運當頭開獎片頭（3.2s @ 60fps）
 *   - public/effects/grand-bg.webm     特等獎 · 鴻運當頭動態背景（6.0s @ 60fps 無縫循環）
 *
 * 執行方式：
 *   .\node_modules\.bin\electron.cmd scripts/create-effect-videos.mjs
 */

import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = path.resolve(__dirname, '..', 'public', 'effects')
fs.mkdirSync(OUT_DIR, { recursive: true })

const JOBS = [
  { file: 'first-intro.webm', theme: 'gold', kind: 'intro', durationMs: 2500 },
  { file: 'first-bg.webm', theme: 'gold', kind: 'bg', durationMs: 6000 },
  { file: 'grand-intro.webm', theme: 'crimson', kind: 'grand-intro', durationMs: 3200 },
  { file: 'grand-bg.webm', theme: 'crimson', kind: 'grand-bg', durationMs: 6000 },
]

const HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden}</style></head>
<body>
<canvas id="c" width="1920" height="1080"></canvas>
<script>
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const W = 1920, H = 1080, CX = W / 2, CY = H / 2;
const S = W / 1280; // 1.5x 高畫質比例縮放因子

function mulberry32(seed) {
  return function() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawFourStar(ctx, x, y, r, rot, color, alpha, blur = 0) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = color;
  if (blur > 0) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.quadraticCurveTo(0, 0, 0, r);
  ctx.quadraticCurveTo(0, 0, -r, 0);
  ctx.quadraticCurveTo(0, 0, 0, -r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const PALETTES = {
  gold: {
    bgTop: '#0b0816',
    bgMid: '#1c1428',
    bgCore: '#5c3f14',
    beam1: 'rgba(255, 224, 150, 0.20)',
    beam2: 'rgba(240, 185, 76, 0.14)',
    silk: [
      'rgba(255, 212, 122, 0.16)',
      'rgba(235, 175, 72, 0.13)',
      'rgba(255, 238, 188, 0.11)',
      'rgba(196, 134, 42, 0.12)',
    ],
    ring: '#ffe099',
    ringDash: '#f5be5b',
    coreGlow: ['rgba(255,250,224,0.95)', 'rgba(255,212,115,0.65)', 'rgba(222,152,48,0.22)', 'rgba(222,152,48,0)'],
    particles: ['#fffbe6', '#ffe49e', '#ffcf6b', '#f2ab3c', '#ffd985'],
    rayHead: '#fffbe6',
    rayMid: '#ffd275',
    rayTail: 'rgba(232, 162, 54, 0)',
  },
  crimson: {
    bgTop: '#120409',
    bgMid: '#2a0712',
    bgCore: '#7a0e22',
    beam1: 'rgba(255, 76, 94, 0.24)',
    beam2: 'rgba(255, 196, 112, 0.14)',
    silk: [
      'rgba(235, 34, 58, 0.20)',
      'rgba(255, 92, 84, 0.15)',
      'rgba(255, 198, 112, 0.12)',
      'rgba(176, 14, 38, 0.18)',
    ],
    ring: '#ff6e7a',
    ringDash: '#ffd285',
    coreGlow: ['rgba(255,244,228,0.95)', 'rgba(255,88,96,0.72)', 'rgba(204,22,44,0.26)', 'rgba(204,22,44,0)'],
    particles: ['#ff4757', '#ff6b6b', '#e61e34', '#ff9f7f', '#ffe099', '#fff4df'],
    rayHead: '#fff5e6',
    rayMid: '#ff5263',
    rayTail: 'rgba(218, 22, 46, 0)',
  },
};

function makeLoopScene(theme) {
  const pal = PALETTES[theme];
  const rand = mulberry32(theme === 'crimson' ? 202609 : 202601);
  const sparks = Array.from({ length: 150 }, () => ({
    x: rand() * W,
    y: rand() * H,
    speedY: 1 + Math.floor(rand() * 3), // 整數倍環繞，確保完美無縫循環
    swayAmp: 12 + rand() * 34,
    swayFreq: 1 + Math.floor(rand() * 2),
    phase: rand() * Math.PI * 2,
    size: (1.6 + rand() * 4.4) * S,
    isStar: rand() < 0.28,
    color: pal.particles[Math.floor(rand() * pal.particles.length)],
    twinkle: 1 + Math.floor(rand() * 3),
  }));

  const bokehs = Array.from({ length: 18 }, () => ({
    x: rand() * W,
    y: rand() * H,
    r: (30 + rand() * 90) * S,
    dx: (16 + rand() * 40) * S,
    dy: (10 + rand() * 28) * S,
    phase: rand() * Math.PI * 2,
    color: pal.particles[Math.floor(rand() * pal.particles.length)],
    alpha: 0.04 + rand() * 0.06,
  }));

  return function draw(p) {
    const tau = Math.PI * 2;
    // 1. 深邃漸變底色
    const bg = ctx.createRadialGradient(CX, CY * 0.92, 40, CX, CY, W * 0.72);
    bg.addColorStop(0, pal.bgCore);
    bg.addColorStop(0.45, pal.bgMid);
    bg.addColorStop(1, pal.bgTop);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 2. 柔焦散景呼吸光斑
    ctx.globalCompositeOperation = 'lighter';
    for (const b of bokehs) {
      const bx = b.x + Math.sin(p * tau + b.phase) * b.dx;
      const by = b.y + Math.cos(p * tau + b.phase) * b.dy;
      const a = b.alpha * (0.65 + 0.35 * Math.sin(p * tau * 2 + b.phase));
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, b.r);
      g.addColorStop(0, b.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, b.r, 0, tau);
      ctx.fill();
      ctx.restore();
    }

    // 3. 多層絲綢流體光浪（週期相位嚴格閉合）
    for (let layer = 0; layer < 4; layer++) {
      ctx.save();
      ctx.beginPath();
      const baseY = H * (0.34 + layer * 0.14);
      const amp = 46 + layer * 18;
      const freq = 1.6 + layer * 0.45;
      const dir = layer % 2 === 0 ? 1 : -1;
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 24) {
        const nx = x / W;
        const y = baseY
          + Math.sin(nx * tau * freq + p * tau * dir + layer) * amp
          + Math.cos(nx * tau * (freq * 0.5) - p * tau * dir * 2 + layer * 1.7) * (amp * 0.42);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, baseY - amp * 1.6, 0, H);
      grad.addColorStop(0, pal.silk[layer]);
      grad.addColorStop(0.55, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    // 4. 頂部舞台體積追光燈柱
    const drawBeam = (ox, angle, spread, color) => {
      ctx.save();
      ctx.translate(ox, -60);
      ctx.rotate(angle);
      const g = ctx.createLinearGradient(0, 0, 0, H * 1.35);
      g.addColorStop(0, color);
      g.addColorStop(0.75, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-26, 0);
      ctx.lineTo(26, 0);
      ctx.lineTo(spread, H * 1.35);
      ctx.lineTo(-spread, H * 1.35);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    const sway = Math.sin(p * tau);
    drawBeam(W * 0.22, -0.32 + sway * 0.18, 220, pal.beam1);
    drawBeam(W * 0.78, 0.32 - sway * 0.18, 220, pal.beam1);
    drawBeam(W * 0.5, sway * 0.14, 260, pal.beam2);

    // 5. 舞台中央極淡星軌環（低飽和不搶前景文字）
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(p * tau);
    ctx.strokeStyle = pal.ring;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(0, 0, 265 * S, 0, tau);
    ctx.stroke();
    drawFourStar(ctx, 0, -265 * S, 11 * S, 0, pal.ring, 0.65, 14);
    drawFourStar(ctx, 0, 265 * S, 11 * S, 0, pal.ring, 0.65, 14);
    ctx.restore();

    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(-p * tau * 2);
    ctx.setLineDash([10 * S, 12 * S]);
    ctx.strokeStyle = pal.ringDash;
    ctx.globalAlpha = 0.20;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 200 * S, 0, tau);
    ctx.stroke();
    ctx.restore();

    // 6. 3D 景深升騰星塵（完美模循環）
    for (const s of sparks) {
      const y = ((s.y - p * H * s.speedY) % H + H) % H;
      const x = s.x + Math.sin(p * tau * s.swayFreq + s.phase) * s.swayAmp;
      const edgeFade = Math.sin((y / H) * Math.PI);
      const twinkle = 0.45 + 0.55 * Math.sin(p * tau * s.twinkle + s.phase);
      const alpha = edgeFade * twinkle * 0.85;
      if (s.isStar) {
        drawFourStar(ctx, x, y, s.size * 1.9, p * tau + s.phase, s.color, alpha, 10);
      } else {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(x, y, s.size * 0.65, 0, tau);
        ctx.fill();
        ctx.restore();
      }
    }

    // 7. 邊緣柔暗壓角，襯托前景姓名卡片
    ctx.globalCompositeOperation = 'source-over';
    const vig = ctx.createRadialGradient(CX, CY, H * 0.28, CX, CY, W * 0.68);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(5,3,10,0.48)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  };
}

function makeIntroScene(theme) {
  const pal = PALETTES[theme];
  const isGrand = theme === 'crimson';
  const rand = mulberry32(isGrand ? 888888 : 666666);
  const rays = Array.from({ length: isGrand ? 24 : 16 }, (_, i) => ({
    angle: (Math.PI * 2 * i) / (isGrand ? 24 : 16) + (rand() - 0.5) * 0.12,
    delay: rand() * 0.22,
    len: (160 + rand() * 240) * S,
    width: (1.5 + rand() * 2.4) * S,
    color: pal.particles[i % pal.particles.length],
  }));
  const bursts = Array.from({ length: isGrand ? 160 : 120 }, () => {
    const a = rand() * Math.PI * 2;
    const sp = (140 + rand() * 520) * S;
    return {
      angle: a,
      dist: sp,
      size: (2.2 + rand() * 5.2) * S,
      isStar: rand() < 0.38,
      color: pal.particles[Math.floor(rand() * pal.particles.length)],
      spin: (rand() - 0.5) * 6,
    };
  });
  const warpStars = Array.from({ length: 200 }, () => ({
    angle: rand() * Math.PI * 2,
    r0: (120 + rand() * 680) * S,
    size: (1.3 + rand() * 2.6) * S,
    color: pal.particles[Math.floor(rand() * pal.particles.length)],
  }));

  return function draw(p) {
    const tau = Math.PI * 2;
    ctx.globalCompositeOperation = 'source-over';
    const bg = ctx.createRadialGradient(CX, CY, 20, CX, CY, W * 0.72);
    bg.addColorStop(0, pal.bgCore);
    bg.addColorStop(0.45, pal.bgMid);
    bg.addColorStop(1, pal.bgTop);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = 'lighter';

    // Phase 1 (0 ~ 0.52): 3D 星塵向中心極速聚能 + 流星射線匯入
    const gather = Math.min(1, p / 0.5);
    const gatherEase = 1 - Math.pow(1 - gather, 3);
    for (const st of warpStars) {
      const r = st.r0 * (1 - gatherEase * 0.92);
      const rTail = Math.min(st.r0, r + 35 + gather * 90);
      const x1 = CX + Math.cos(st.angle) * r;
      const y1 = CY + Math.sin(st.angle) * r;
      const x2 = CX + Math.cos(st.angle) * rTail;
      const y2 = CY + Math.sin(st.angle) * rTail;
      const a = Math.sin(Math.min(1, p / 0.56) * Math.PI) * 0.85;
      if (a <= 0.01) continue;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.size;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.restore();
    }

    for (const ray of rays) {
      const lp = (p - ray.delay) / 0.42;
      if (lp <= 0 || lp >= 1) continue;
      const ease = 1 - Math.pow(1 - lp, 2.6);
      const dist = 680 * (1 - ease);
      const x1 = CX + Math.cos(ray.angle) * dist;
      const y1 = CY + Math.sin(ray.angle) * dist;
      const x2 = CX + Math.cos(ray.angle) * (dist + ray.len * (1 - lp * 0.6));
      const y2 = CY + Math.sin(ray.angle) * (dist + ray.len * (1 - lp * 0.6));
      const grad = ctx.createLinearGradient(x1, y1, x2, y2);
      grad.addColorStop(0, pal.rayHead);
      grad.addColorStop(0.25, pal.rayMid);
      grad.addColorStop(1, pal.rayTail);
      ctx.save();
      ctx.globalAlpha = Math.sin(lp * Math.PI);
      ctx.strokeStyle = grad;
      ctx.lineWidth = ray.width;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    // 中央星門與旋轉雙環 (0.18 ~ 0.96)
    const gateIn = Math.max(0, Math.min(1, (p - 0.16) / 0.28));
    const gateOut = Math.max(0, Math.min(1, (1 - p) / 0.18));
    const gateAlpha = gateIn * gateOut;
    if (gateAlpha > 0.01) {
      const scale = (0.25 + 0.78 * (1 - Math.pow(1 - gateIn, 3)) + Math.max(0, p - 0.5) * 0.25) * S;
      // 核心光爆球
      const coreR = (isGrand ? 220 : 180) * scale;
      const cg = ctx.createRadialGradient(CX, CY, 0, CX, CY, coreR);
      cg.addColorStop(0, pal.coreGlow[0]);
      cg.addColorStop(0.22, pal.coreGlow[1]);
      cg.addColorStop(0.58, pal.coreGlow[2]);
      cg.addColorStop(1, pal.coreGlow[3]);
      ctx.save();
      ctx.globalAlpha = gateAlpha * 0.95;
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(CX, CY, coreR, 0, tau);
      ctx.fill();
      ctx.restore();

      // 外旋轉環
      ctx.save();
      ctx.translate(CX, CY);
      ctx.rotate(p * tau * 0.9);
      ctx.globalAlpha = gateAlpha * 0.85;
      ctx.strokeStyle = pal.ring;
      ctx.shadowColor = pal.ring;
      ctx.shadowBlur = 18;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, 148 * scale, 0, tau);
      ctx.stroke();
      drawFourStar(ctx, 0, -148 * scale, 13, 0, pal.rayHead, gateAlpha, 16);
      drawFourStar(ctx, 0, 148 * scale, 13, 0, pal.rayHead, gateAlpha, 16);
      ctx.restore();

      // 內逆轉虛線環
      ctx.save();
      ctx.translate(CX, CY);
      ctx.rotate(-p * tau * 1.4);
      ctx.setLineDash([10, 8]);
      ctx.globalAlpha = gateAlpha * 0.72;
      ctx.strokeStyle = pal.ringDash;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, 112 * scale, 0, tau);
      ctx.stroke();
      ctx.restore();

      // 中心大星芒
      drawFourStar(ctx, CX, CY, (isGrand ? 84 : 68) * scale, p * 0.6, pal.rayHead, gateAlpha, 26);
    }

    // Phase 2 (0.44 ~ 1.0): 能量爆發衝擊波 + 禮花星芒四散
    if (p > 0.44) {
      const bp = (p - 0.44) / 0.56;
      const waveCount = isGrand ? 3 : 2;
      for (let w = 0; w < waveCount; w++) {
        const wp = (bp - w * 0.14) / 0.72;
        if (wp <= 0 || wp >= 1) continue;
        const wr = 60 + wp * 640;
        ctx.save();
        ctx.globalAlpha = (1 - wp) * 0.82;
        ctx.strokeStyle = w === 1 ? pal.ringDash : pal.ring;
        ctx.shadowColor = pal.ring;
        ctx.shadowBlur = 20;
        ctx.lineWidth = 3.5 * (1 - wp * 0.6);
        ctx.beginPath();
        ctx.arc(CX, CY, wr, 0, tau);
        ctx.stroke();
        ctx.restore();
      }

      // 閃爆高光瞬間
      if (bp < 0.28) {
        const fa = Math.sin((bp / 0.28) * Math.PI) * 0.68;
        const fg = ctx.createRadialGradient(CX, CY, 0, CX, CY, 520);
        fg.addColorStop(0, pal.rayHead);
        fg.addColorStop(0.45, pal.rayMid);
        fg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalAlpha = fa;
        ctx.fillStyle = fg;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }

      // 禮花星芒四散
      const bEase = 1 - Math.pow(1 - bp, 2.4);
      const bAlpha = bp < 0.68 ? 1 : Math.max(0, 1 - (bp - 0.68) / 0.32);
      for (const b of bursts) {
        const x = CX + Math.cos(b.angle) * b.dist * bEase;
        const y = CY + Math.sin(b.angle) * b.dist * bEase + bp * bp * 65;
        if (b.isStar) {
          drawFourStar(ctx, x, y, b.size * 1.8, bp * b.spin, b.color, bAlpha * 0.95, 10);
        } else {
          ctx.save();
          ctx.globalAlpha = bAlpha * 0.9;
          ctx.fillStyle = b.color;
          ctx.shadowColor = b.color;
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(x, y, b.size * 0.65, 0, tau);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // 末尾絲滑淡出，銜接大螢幕
    if (p > 0.86) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(0,0,0,' + ((p - 0.86) / 0.14).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  };
}

/* ================================================================== */
/* 特等獎專屬 · 「鴻運當頭」視覺體系（與一等獎星河構圖完全區隔）            */
/* ================================================================== */

function drawLantern(ctx, x, y, scale, alpha, glowPhase) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  const g = ctx.createRadialGradient(0, 2, 2, 0, 2, 42);
  g.addColorStop(0, 'rgba(255, 224, 140, 0.55)');
  g.addColorStop(0.35, 'rgba(255, 68, 72, 0.34)');
  g.addColorStop(1, 'rgba(220, 20, 40, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 2, 42, 0, Math.PI * 2);
  ctx.fill();

  // 孔明燈 / 祥燈燈身（梯形圓潤剪影 + 精緻金邊與底部流蘇，1080p 更顯銳利立體）
  const body = ctx.createLinearGradient(0, -18, 0, 16);
  body.addColorStop(0, '#b50f26');
  body.addColorStop(0.5, '#ff3f48');
  body.addColorStop(1, '#ffde94');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-11, -14);
  ctx.quadraticCurveTo(0, -21, 11, -14);
  ctx.quadraticCurveTo(14, 0, 8, 14);
  ctx.lineTo(-8, 14);
  ctx.quadraticCurveTo(-14, 0, -11, -14);
  ctx.closePath();
  ctx.fill();

  // 精緻金絲燈骨輪廓
  ctx.strokeStyle = 'rgba(255, 224, 150, 0.58)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 底部燈框與短金穗
  ctx.strokeStyle = 'rgba(255, 214, 128, 0.72)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-7.5, 14);
  ctx.lineTo(7.5, 14);
  ctx.moveTo(0, 14);
  ctx.lineTo(0, 21);
  ctx.stroke();

  const flame = 0.78 + 0.22 * Math.sin(glowPhase);
  ctx.fillStyle = 'rgba(255, 250, 220, ' + flame.toFixed(2) + ')';
  ctx.beginPath();
  ctx.ellipse(0, 10.5, 5.2, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawAuspiciousCloud(ctx, cx, cy, scale, alpha, flip = 1) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(cx, cy);
  ctx.scale(scale * flip, scale);
  // 用多層柔光漸變雲團疊出電影級國風瑞雲煙霞，避免硬描邊產生幾何交線
  const puffs = [
    { x: -66, y: 12, r: 52, c0: 'rgba(232, 34, 54, 0.52)', c1: 'rgba(92, 10, 24, 0)' },
    { x: -18, y: -12, r: 66, c0: 'rgba(255, 186, 102, 0.42)', c1: 'rgba(180, 20, 42, 0)' },
    { x: 34, y: -4, r: 58, c0: 'rgba(245, 52, 68, 0.48)', c1: 'rgba(110, 12, 26, 0)' },
    { x: 80, y: 14, r: 46, c0: 'rgba(255, 204, 122, 0.34)', c1: 'rgba(130, 16, 32, 0)' },
  ];
  for (const pf of puffs) {
    const g = ctx.createRadialGradient(pf.x, pf.y - pf.r * 0.18, pf.r * 0.08, pf.x, pf.y, pf.r);
    g.addColorStop(0, pf.c0);
    g.addColorStop(1, pf.c1);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(pf.x, pf.y, pf.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawTopSunRays(ctx, p, intensity = 1, rayCount = 14) {
  const tau = Math.PI * 2;
  const sunX = CX;
  const sunY = -28;

  const core = ctx.createRadialGradient(sunX, sunY + 38 * S, 12 * S, sunX, sunY + 38 * S, 460 * S);
  core.addColorStop(0, 'rgba(255, 248, 218, ' + (0.68 * intensity).toFixed(3) + ')');
  core.addColorStop(0.16, 'rgba(255, 200, 102, ' + (0.48 * intensity).toFixed(3) + ')');
  core.addColorStop(0.42, 'rgba(232, 32, 52, ' + (0.34 * intensity).toFixed(3) + ')');
  core.addColorStop(1, 'rgba(180, 12, 32, 0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < rayCount; i++) {
    const baseAngle = Math.PI * 0.1 + (Math.PI * 0.8 * i) / (rayCount - 1);
    const sway = Math.sin(p * tau + i * 0.9) * 0.045;
    const angle = baseAngle + sway;
    const pulse = 0.55 + 0.45 * Math.sin(p * tau * 2 + i * 1.3);
    const rayLen = H * 1.25;
    const halfSpread = 0.032 + (i % 2 === 0 ? 0.015 : 0);

    ctx.save();
    ctx.translate(sunX, sunY);
    const g = ctx.createLinearGradient(0, 0, Math.cos(angle) * rayLen, Math.sin(angle) * rayLen);
    g.addColorStop(0, i % 2 === 0
      ? 'rgba(255, 224, 146, ' + (0.28 * pulse * intensity).toFixed(3) + ')'
      : 'rgba(255, 78, 86, ' + (0.25 * pulse * intensity).toFixed(3) + ')');
    g.addColorStop(0.65, 'rgba(230, 34, 54, ' + (0.08 * pulse * intensity).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(230, 34, 54, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle - halfSpread) * rayLen, Math.sin(angle - halfSpread) * rayLen);
    ctx.lineTo(Math.cos(angle + halfSpread) * rayLen, Math.sin(angle + halfSpread) * rayLen);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function makeGrandHongyunBgScene() {
  const rand = mulberry32(2026888);
  const tau = Math.PI * 2;
  const lanterns = Array.from({ length: 22 }, (_, i) => ({
    x: (i < 11 ? 0.04 + rand() * 0.30 : 0.66 + rand() * 0.30) * W,
    y: rand() * H,
    speedY: 1,
    swayAmp: 12 + rand() * 20,
    phase: rand() * tau,
    scale: 0.48 + rand() * 0.72,
  }));

  const goldRain = Array.from({ length: 130 }, () => ({
    x: rand() * W,
    y: rand() * H,
    speedY: 1 + Math.floor(rand() * 2),
    swayAmp: 10 + rand() * 24,
    phase: rand() * tau,
    size: 2.0 + rand() * 4.2,
    isStar: rand() < 0.32,
    color: ['#fff7da', '#ffe194', '#ffcf64', '#ff7a7a', '#ff4757'][Math.floor(rand() * 5)],
    twinkle: 1 + Math.floor(rand() * 3),
  }));

  return function draw(p) {
    ctx.globalCompositeOperation = 'source-over';
    const bg = ctx.createRadialGradient(CX, 40, 40, CX, CY * 0.85, W * 0.78);
    bg.addColorStop(0, '#961224');
    bg.addColorStop(0.42, '#470815');
    bg.addColorStop(1, '#160308');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = 'lighter';
    drawTopSunRays(ctx, p, 0.92, 14);

    for (const side of [-1, 1]) {
      for (let k = 0; k < 2; k++) {
        ctx.save();
        ctx.beginPath();
        const anchorX = side < 0 ? W * (0.09 + k * 0.08) : W * (0.91 - k * 0.08);
        for (let y = -40; y <= H + 40; y += 22) {
          const ny = y / H;
          const x = anchorX + Math.sin(ny * tau * 1.5 - p * tau + k * 1.4) * (36 + k * 16) * side;
          if (y === -40) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        // 多層無濾鏡絲帶：外層柔光 + 內層銳利金紅絲線，1080p 更清晰且不拖慢渲染
        ctx.strokeStyle = k === 0 ? 'rgba(255, 64, 76, 0.14)' : 'rgba(255, 212, 124, 0.12)';
        ctx.lineWidth = (k === 0 ? 46 : 20) * S;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.strokeStyle = k === 0 ? 'rgba(255, 112, 118, 0.22)' : 'rgba(255, 232, 168, 0.24)';
        ctx.lineWidth = (k === 0 ? 12 : 4.5) * S;
        ctx.stroke();
        ctx.restore();
      }
    }

    const cloudDrift = Math.sin(p * tau) * 18 * S;
    drawAuspiciousCloud(ctx, 145 * S + cloudDrift, 56 * S, 1.35 * S, 0.42, 1);
    drawAuspiciousCloud(ctx, W - 145 * S - cloudDrift, 56 * S, 1.35 * S, 0.42, -1);
    drawAuspiciousCloud(ctx, 88 * S - cloudDrift * 0.7, H - 52 * S, 1.1 * S, 0.30, 1);
    drawAuspiciousCloud(ctx, W - 88 * S + cloudDrift * 0.7, H - 52 * S, 1.1 * S, 0.30, -1);

    for (const l of lanterns) {
      const y = ((l.y - p * H * l.speedY) % H + H) % H;
      const x = l.x + Math.sin(p * tau + l.phase) * l.swayAmp * S;
      const fade = Math.sin((y / H) * Math.PI);
      drawLantern(ctx, x, y, l.scale * S, fade * 0.88, p * tau * 3 + l.phase);
    }

    for (const r of goldRain) {
      const y = ((r.y + p * H * r.speedY) % H + H) % H;
      const x = r.x + Math.sin(p * tau + r.phase) * r.swayAmp * S;
      const fade = Math.sin((y / H) * Math.PI);
      const tw = 0.52 + 0.48 * Math.sin(p * tau * r.twinkle + r.phase);
      const a = fade * tw * 0.92;
      if (r.isStar) {
        drawFourStar(ctx, x, y, r.size * 2.0 * S, p * tau + r.phase, r.color, a, 12);
      } else {
        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(x, y);
        ctx.rotate(p * tau * 2 + r.phase);
        ctx.fillStyle = r.color;
        ctx.shadowColor = r.color;
        ctx.shadowBlur = 8;
        const flip = Math.max(0.28, Math.abs(Math.cos(p * tau * 3 + r.phase)));
        const rs = r.size * S;
        ctx.fillRect(-rs, -rs * 0.5 * flip, rs * 2, rs * flip);
        ctx.restore();
      }
    }

    ctx.globalCompositeOperation = 'source-over';
    const vig = ctx.createRadialGradient(CX, CY, H * 0.25, CX, CY, W * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(12,2,5,0.44)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  };
}

function makeGrandHongyunIntroScene() {
  const rand = mulberry32(2026999);
  const tau = Math.PI * 2;

  const cascade = Array.from({ length: 240 }, () => ({
    x0: CX + (rand() - 0.5) * 420 * S,
    spreadX: (rand() - 0.5) * 860 * S,
    delay: rand() * 0.36,
    size: (2.2 + rand() * 5.0) * S,
    isStar: rand() < 0.42,
    color: ['#fff8df', '#ffe296', '#ffcf64', '#ff5b68', '#ff3346'][Math.floor(rand() * 5)],
    rotSpeed: (rand() - 0.5) * 8,
  }));

  const fireworks = [
    { cx: W * 0.24, cy: H * 0.30, start: 0.46, count: 72 },
    { cx: W * 0.76, cy: H * 0.28, start: 0.56, count: 72 },
    { cx: W * 0.50, cy: H * 0.22, start: 0.65, count: 90 },
  ].map((fw, idx) => ({
    ...fw,
    sparks: Array.from({ length: fw.count }, (_, i) => {
      const a = (tau * i) / fw.count + (rand() - 0.5) * 0.14;
      const layer = i % 2 === 0 ? 1 : 0.62;
      return {
        angle: a,
        dist: (130 + rand() * 140) * layer * S,
        size: (2.2 + rand() * 3.8) * S,
        isStar: i % 4 === 0,
        color: i % 3 === 0 ? '#ffe599' : (idx === 2 && i % 2 === 0 ? '#fff6dd' : '#ff4757'),
      };
    }),
  }));

  const lanterns = Array.from({ length: 14 }, (_, i) => ({
    x: (i < 7 ? 0.06 + rand() * 0.24 : 0.70 + rand() * 0.24) * W,
    y0: H + 40 * S + rand() * 120 * S,
    rise: (320 + rand() * 440) * S,
    scale: (0.58 + rand() * 0.65) * S,
    phase: rand() * tau,
  }));

  return function draw(p) {
    ctx.globalCompositeOperation = 'source-over';
    const bg = ctx.createRadialGradient(CX, 20, 20, CX, CY * 0.7, W * 0.78);
    bg.addColorStop(0, '#b51428');
    bg.addColorStop(0.45, '#4d0815');
    bg.addColorStop(1, '#140307');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = 'lighter';

    const beamIn = Math.min(1, p / 0.28);
    const beamEase = 1 - Math.pow(1 - beamIn, 3);
    const beamH = H * 1.15 * beamEase;
    const beamW = (90 + 260 * Math.sin(Math.min(1, p / 0.65) * Math.PI * 0.7)) * S;
    const beamAlpha = p < 0.85 ? 0.92 : Math.max(0, 1 - (p - 0.85) / 0.15);

    // 雙層柔和降光柱（外層羽化 + 內層高光核心），替代重型全螢幕 filter blur
    for (const layer of [
      { topW: 118 * S, botW: beamW * 1.45, mult: 0.42 },
      { topW: 72 * S, botW: beamW * 0.96, mult: 0.85 },
    ]) {
      const beamGrad = ctx.createLinearGradient(0, 0, 0, Math.max(10, beamH));
      beamGrad.addColorStop(0, 'rgba(255, 248, 214, ' + (0.76 * beamAlpha * layer.mult).toFixed(3) + ')');
      beamGrad.addColorStop(0.32, 'rgba(255, 198, 100, ' + (0.44 * beamAlpha * layer.mult).toFixed(3) + ')');
      beamGrad.addColorStop(0.7, 'rgba(235, 32, 54, ' + (0.26 * beamAlpha * layer.mult).toFixed(3) + ')');
      beamGrad.addColorStop(1, 'rgba(235, 32, 54, 0)');
      ctx.save();
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(CX - layer.topW, -20 * S);
      ctx.lineTo(CX + layer.topW, -20 * S);
      ctx.lineTo(CX + layer.botW, beamH);
      ctx.lineTo(CX - layer.botW, beamH);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    const sunIntensity = Math.min(1.15, p * 2.2) * beamAlpha;
    drawTopSunRays(ctx, p * 0.6, sunIntensity, 16);

    const cloudOpen = 1 - Math.pow(1 - Math.min(1, p / 0.55), 2.4);
    const cloudFade = p < 0.78 ? 0.68 : Math.max(0, 0.68 * (1 - (p - 0.78) / 0.22));
    drawAuspiciousCloud(ctx, CX - (90 + cloudOpen * 420) * S, 110 * S, 1.9 * S, cloudFade, 1);
    drawAuspiciousCloud(ctx, CX + (90 + cloudOpen * 420) * S, 110 * S, 1.9 * S, cloudFade, -1);
    drawAuspiciousCloud(ctx, CX - (40 + cloudOpen * 470) * S, 220 * S, 1.45 * S, cloudFade * 0.85, 1);
    drawAuspiciousCloud(ctx, CX + (40 + cloudOpen * 470) * S, 220 * S, 1.45 * S, cloudFade * 0.85, -1);

    for (const c of cascade) {
      const lp = (p - c.delay) / 0.62;
      if (lp <= 0 || lp >= 1) continue;
      const fall = lp * lp * 0.35 + lp * 0.65;
      const x = c.x0 + c.spreadX * (lp * 0.85);
      const y = -20 + fall * (H + 90);
      const a = Math.sin(lp * Math.PI) * 0.95;
      if (c.isStar) {
        drawFourStar(ctx, x, y, c.size * 1.9, lp * c.rotSpeed, c.color, a, 0);
      } else {
        ctx.save();
        ctx.globalAlpha = a * 0.35;
        ctx.fillStyle = c.color;
        ctx.beginPath();
        ctx.arc(x, y, c.size * 1.35, 0, tau);
        ctx.fill();
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(x, y, c.size * 0.68, 0, tau);
        ctx.fill();
        ctx.restore();
      }
    }

    for (const l of lanterns) {
      const y = l.y0 - p * l.rise;
      const x = l.x + Math.sin(p * tau + l.phase) * 18;
      drawLantern(ctx, x, y, l.scale, Math.min(1, p * 2.5) * beamAlpha * 0.9, p * tau * 4 + l.phase);
    }

    if (p > 0.2 && p < 0.94) {
      const sp = Math.min(1, (p - 0.2) / 0.25);
      const sOut = p > 0.78 ? Math.max(0, 1 - (p - 0.78) / 0.16) : 1;
      const sEase = 1 - Math.pow(1 - sp, 3);
      const cy = H * 0.36;
      ctx.save();
      ctx.translate(CX, cy);
      ctx.globalAlpha = sEase * sOut * 0.92;
      ctx.strokeStyle = '#ffd98a';
      ctx.shadowColor = '#ff3b4d';
      ctx.shadowBlur = 28;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 96 * S * sEase, 0, tau);
      ctx.stroke();
      ctx.restore();

      drawFourStar(ctx, CX, cy, 66 * S * sEase, p * 0.5, '#fff8e2', sEase * sOut, 30);
      drawFourStar(ctx, CX, cy, 42 * S * sEase, Math.PI / 4 - p * 0.4, '#ff6e76', sEase * sOut * 0.9, 20);
    }

    for (const fw of fireworks) {
      const fp = (p - fw.start) / 0.42;
      if (fp <= 0 || fp >= 1) continue;
      const ease = 1 - Math.pow(1 - fp, 2.5);
      const alpha = fp < 0.6 ? 1 : Math.max(0, 1 - (fp - 0.6) / 0.4);
      if (fp < 0.25) {
        const fa = (1 - fp / 0.25) * 0.72;
        const fg = ctx.createRadialGradient(fw.cx, fw.cy, 0, fw.cx, fw.cy, 150);
        fg.addColorStop(0, '#fff7de');
        fg.addColorStop(0.45, '#ff4757');
        fg.addColorStop(1, 'rgba(255,71,87,0)');
        ctx.save();
        ctx.globalAlpha = fa;
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(fw.cx, fw.cy, 150, 0, tau);
        ctx.fill();
        ctx.restore();
      }
      for (const s of fw.sparks) {
        const sx = fw.cx + Math.cos(s.angle) * s.dist * ease;
        const sy = fw.cy + Math.sin(s.angle) * s.dist * ease + fp * fp * 48;
        if (s.isStar) {
          drawFourStar(ctx, sx, sy, s.size * 1.8, fp * 3, s.color, alpha, 0);
        } else {
          ctx.save();
          ctx.globalAlpha = alpha * 0.34;
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(sx, sy, s.size * 1.25, 0, tau);
          ctx.fill();
          ctx.globalAlpha = alpha * 0.94;
          ctx.beginPath();
          ctx.arc(sx, sy, s.size * 0.65, 0, tau);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    if (p > 0.87) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(18,3,7,' + ((p - 0.87) / 0.13).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  };
}

window.renderJob = async function(job) {
  const draw = job.kind === 'grand-intro'
    ? makeGrandHongyunIntroScene()
    : job.kind === 'grand-bg'
      ? makeGrandHongyunBgScene()
      : job.kind === 'intro'
        ? makeIntroScene(job.theme)
        : makeLoopScene(job.theme);

  const fps = 60;
  const totalFrames = Math.round((job.durationMs / 1000) * fps);
  const frameDurationUs = Math.round(1_000_000 / fps);
  const bitrate = job.kind.includes('intro') ? 10_000_000 : 8_000_000;

  const encodedChunks = [];
  let encodeErr = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      encodedChunks.push({
        type: chunk.type,
        timestampUs: chunk.timestamp,
        data,
      });
    },
    error: (err) => { encodeErr = err; },
  });

  encoder.configure({
    codec: 'vp09.00.41.08',
    width: W,
    height: H,
    bitrate,
    framerate: fps,
    latencyMode: 'quality',
  });

  // 離線逐幀精準編碼：不依賴即時 setTimeout，杜絕掉幀與時鐘抖動
  for (let i = 0; i < totalFrames; i++) {
    if (encodeErr) throw encodeErr;
    while (encoder.encodeQueueSize > 8) {
      await new Promise((r) => setTimeout(r, 4));
    }
    draw(i / totalFrames);
    const timestamp = Math.round((i * 1_000_000) / fps);
    const frame = new VideoFrame(canvas, { timestamp, duration: frameDurationUs });
    encoder.encode(frame, { keyFrame: i % fps === 0 });
    frame.close();
  }

  await encoder.flush();
  encoder.close();
  if (encodeErr) throw encodeErr;

  // 將編碼後的 VP9 幀流返回主程序封裝為標準 WebM 容器
  return {
    fps,
    width: W,
    height: H,
    durationMs: (totalFrames * 1000) / fps,
    chunks: encodedChunks.map((c) => ({
      type: c.type,
      timestampUs: c.timestampUs,
      base64: (() => {
        let bin = '';
        const step = 0x8000;
        for (let off = 0; off < c.data.length; off += step) {
          bin += String.fromCharCode.apply(null, c.data.subarray(off, off + step));
        }
        return btoa(bin);
      })(),
    })),
  };
};
</script>
</body>
</html>`

// 極簡標準 EBML / WebM 封裝器（無外部依賴，TimestampScale = 1ms，每關鍵幀分簇）
function ebmlVint(size) {
  let len = 1
  while (len < 8 && size >= Math.pow(2, 7 * len) - 1) len++
  const out = Buffer.alloc(len)
  let val = BigInt(size)
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(val & 0xffn)
    val >>= 8n
  }
  out[0] |= 1 << (8 - len)
  return out
}

function ebmlUint(num) {
  let n = BigInt(num)
  if (n === 0n) return Buffer.from([0])
  const bytes = []
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn))
    n >>= 8n
  }
  return Buffer.from(bytes)
}

function ebmlFloat64(num) {
  const b = Buffer.alloc(8)
  b.writeDoubleBE(num, 0)
  return b
}

function ebmlEl(idBytes, payload) {
  const id = Buffer.from(idBytes)
  const body = Buffer.isBuffer(payload) ? payload : Buffer.concat(payload)
  return Buffer.concat([id, ebmlVint(body.length), body])
}

function muxVp9ToWebm({ width, height, fps, durationMs, chunks }) {
  const ebmlHeader = ebmlEl([0x1a, 0x45, 0xdf, 0xa3], [
    ebmlEl([0x42, 0x86], ebmlUint(1)), // EBMLVersion
    ebmlEl([0x42, 0xf7], ebmlUint(1)), // EBMLReadVersion
    ebmlEl([0x42, 0xf2], ebmlUint(4)), // EBMLMaxIDLength
    ebmlEl([0x42, 0xf3], ebmlUint(8)), // EBMLMaxSizeLength
    ebmlEl([0x42, 0x82], Buffer.from('webm', 'ascii')), // DocType
    ebmlEl([0x42, 0x87], ebmlUint(4)), // DocTypeVersion
    ebmlEl([0x42, 0x85], ebmlUint(2)), // DocTypeReadVersion
  ])

  const segmentInfo = ebmlEl([0x15, 0x49, 0xa9, 0x66], [
    ebmlEl([0x2a, 0xd7, 0xb1], ebmlUint(1_000_000)), // TimestampScale = 1ms
    ebmlEl([0x4d, 0x80], Buffer.from('LuckyNight', 'ascii')),
    ebmlEl([0x57, 0x41], Buffer.from('LuckyNight-WebCodecs', 'ascii')),
    ebmlEl([0x44, 0x89], ebmlFloat64(durationMs)), // Duration (ms)
  ])

  const defaultDurationNs = Math.round(1_000_000_000 / fps)
  const tracks = ebmlEl([0x16, 0x54, 0xae, 0x6b], [
    ebmlEl([0xae], [
      ebmlEl([0xd7], ebmlUint(1)), // TrackNumber
      ebmlEl([0x73, 0xc5], ebmlUint(1)), // TrackUID
      ebmlEl([0x83], ebmlUint(1)), // TrackType: video
      ebmlEl([0x9c], ebmlUint(0)), // FlagLacing: false
      ebmlEl([0x23, 0xe3, 0x83], ebmlUint(defaultDurationNs)), // DefaultDuration
      ebmlEl([0x86], Buffer.from('V_VP9', 'ascii')), // CodecID
      ebmlEl([0xe0], [
        ebmlEl([0xb0], ebmlUint(width)), // PixelWidth
        ebmlEl([0xba], ebmlUint(height)), // PixelHeight
      ]),
    ]),
  ])

  const clusters = []
  let clusterTsMs = 0
  let clusterBlocks = []

  const flushCluster = () => {
    if (clusterBlocks.length === 0) return
    clusters.push(ebmlEl([0x1f, 0x43, 0xb6, 0x75], [
      ebmlEl([0xe7], ebmlUint(clusterTsMs)),
      ...clusterBlocks,
    ]))
    clusterBlocks = []
  }

  for (const chunk of chunks) {
    const tsMs = Math.round(chunk.timestampUs / 1000)
    const isKey = chunk.type === 'key'
    if (clusterBlocks.length === 0 || isKey || tsMs - clusterTsMs > 30000) {
      flushCluster()
      clusterTsMs = tsMs
    }
    const relMs = tsMs - clusterTsMs
    const header = Buffer.alloc(4)
    header[0] = 0x81 // Track 1 VINT
    header.writeInt16BE(relMs, 1)
    header[3] = isKey ? 0x80 : 0x00 // Keyframe flag
    const payload = Buffer.from(chunk.base64, 'base64')
    clusterBlocks.push(ebmlEl([0xa3], [header, payload]))
  }
  flushCluster()

  const segment = ebmlEl([0x18, 0x53, 0x80, 0x67], [segmentInfo, tracks, ...clusters])
  return Buffer.concat([ebmlHeader, segment])
}

app.whenReady().then(async () => {
  // WebCodecs VideoEncoder 需要安全上下文（http://localhost）
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(HTML)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  const win = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: false,
      nodeIntegration: false,
    },
  })

  await win.loadURL(`http://localhost:${port}/`)

  for (const job of JOBS) {
    console.log(`Rendering ${job.file} (${job.theme} / ${job.kind}, ${job.durationMs}ms @ 60fps)...`)
    const result = await win.webContents.executeJavaScript(`window.renderJob(${JSON.stringify(job)})`)
    const webmBuf = muxVp9ToWebm(result)
    const outPath = path.join(OUT_DIR, job.file)
    fs.writeFileSync(outPath, webmBuf)
    console.log(`  -> Saved ${path.relative(path.resolve(__dirname, '..'), outPath)} (${webmBuf.length} bytes, ${result.chunks.length} frames @ ${result.fps}fps)`)
  }

  server.close()
  app.exit(0)
}).catch((err) => {
  console.error(err)
  app.exit(1)
})
