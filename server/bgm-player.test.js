/** 背景音樂：播放中換一首要接著播新的；原本暫停就維持暫停。 */
import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { BgmPlayer } from '../src/lib/audio.ts'

let made = []
class FakeAudio {
  constructor(src) {
    this.src = src
    this.paused = true
    this.blockPlay = false
    made.push(this)
  }
  async play() {
    if (this.blockPlay) throw new Error('NotAllowedError')
    this.paused = false
  }
  pause() {
    this.paused = true
  }
}

beforeEach(() => {
  made = []
  globalThis.Audio = FakeAudio
})

const opts = { volume: 0.5, loop: true }

test('播放中換一首：新的一首接著播', async () => {
  const player = new BgmPlayer()
  await player.loadUrl('/a.mp3', { ...opts, play: false })
  assert.equal(await player.play(), true)
  assert.equal(await player.loadUrl('/b.mp3', { ...opts, play: 'keep' }), true)
  assert.equal(made.length, 2)
  assert.equal(made[0].paused, true, '舊的一首要停下')
  assert.equal(made[1].paused, false, '新的一首要播放')
  assert.equal(player.paused, false)
})

test('暫停中換一首：維持暫停', async () => {
  const player = new BgmPlayer()
  await player.loadUrl('/a.mp3', { ...opts, play: false })
  assert.equal(await player.loadUrl('/b.mp3', { ...opts, play: 'keep' }), false)
  assert.equal(made[1].paused, true)
})

test('第一次載入沒有上一首：不會自己播', async () => {
  const player = new BgmPlayer()
  assert.equal(await player.loadUrl('/a.mp3', { ...opts, play: 'keep' }), false)
  assert.equal(made[0].paused, true)
})

test('接著播被瀏覽器攔下：回報沒有播放', async () => {
  const player = new BgmPlayer()
  await player.loadUrl('/a.mp3', { ...opts, play: false })
  await player.play()
  const original = FakeAudio.prototype.play
  FakeAudio.prototype.play = async () => { throw new Error('NotAllowedError') }
  try {
    assert.equal(await player.loadUrl('/b.mp3', { ...opts, play: 'keep' }), false)
    assert.equal(player.paused, true)
  } finally {
    FakeAudio.prototype.play = original
  }
})
