/** 彩帶：每次揭曉只放一次。畫面上其他狀態改變（背景影片開關、回到待機）不能讓上一輪的彩帶重播。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldPlayConfetti } from '../src/lib/confettiPlay.ts'

const base = { fireKey: 3, playedKey: 2, enabled: true, reducedMotion: false }

test('新的一次揭曉：放彩帶', () => {
  assert.equal(shouldPlayConfetti(base), true)
})

test('同一次揭曉已經放過：不再放', () => {
  assert.equal(shouldPlayConfetti({ ...base, playedKey: 3 }), false)
})

test('還沒有任何揭曉、關閉彩帶、或系統要求減少動態效果時：不放', () => {
  assert.equal(shouldPlayConfetti({ ...base, fireKey: 0, playedKey: 0 }), false)
  assert.equal(shouldPlayConfetti({ ...base, enabled: false }), false)
  assert.equal(shouldPlayConfetti({ ...base, reducedMotion: true }), false)
})
