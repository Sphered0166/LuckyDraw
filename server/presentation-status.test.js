/**
 * 放映狀態查詢：每查一次就要啟動一個 PowerShell 去問 PowerPoint。
 * 控制台和手機各自每隔幾秒查一次，所以同一份簡報的查詢要共用結果，翻頁等指令才不必排在一堆查詢後面。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createStatusSharing } from './presentation-status.js'

function setup(ttlMs = 1500) {
  const clock = { now: 1000 }
  const asked = []
  const pending = []
  /** 假的 PowerPoint 查詢：記下問了什麼，由測試決定何時回答 */
  const ask = (source) => () => new Promise((resolve, reject) => {
    asked.push(source)
    pending.push({ resolve, reject })
  })
  return { clock, asked, pending, sharing: createStatusSharing({ ttlMs, now: () => clock.now }), ask }
}

test('同一份簡報同時有好幾個查詢：只問 PowerPoint 一次，大家拿到同一份結果', async () => {
  const { sharing, asked, pending, ask } = setup()
  const results = [sharing.status('a.pptx', ask('a.pptx')), sharing.status('a.pptx', ask('a.pptx')), sharing.status('a.pptx', ask('a.pptx'))]
  assert.deepEqual(asked, ['a.pptx'])
  pending[0].resolve({ running: true, slide: 2 })
  assert.deepEqual(await Promise.all(results), Array(3).fill({ running: true, slide: 2 }))
})

test('剛查過的結果在短時間內直接沿用，過了時效才再問一次', async () => {
  const { sharing, asked, pending, clock, ask } = setup(1500)
  const first = sharing.status('a.pptx', ask('a.pptx'))
  pending[0].resolve({ running: true, slide: 2 })
  await first
  clock.now += 1400
  assert.deepEqual(await sharing.status('a.pptx', ask('a.pptx')), { running: true, slide: 2 })
  assert.equal(asked.length, 1)
  clock.now += 200
  const later = sharing.status('a.pptx', ask('a.pptx'))
  assert.equal(asked.length, 2)
  pending[1].resolve({ running: true, slide: 3 })
  assert.deepEqual(await later, { running: true, slide: 3 })
})

test('不同的簡報各查各的', async () => {
  const { sharing, asked, ask } = setup()
  void sharing.status('a.pptx', ask('a.pptx'))
  void sharing.status('b.pptx', ask('b.pptx'))
  assert.deepEqual(asked, ['a.pptx', 'b.pptx'])
})

test('翻頁等指令回傳的狀態就是最新狀態：之後的查詢直接沿用，不必再問', async () => {
  const { sharing, asked, ask } = setup()
  assert.deepEqual(await sharing.command('a.pptx', async () => ({ running: true, slide: 5 })), { running: true, slide: 5 })
  assert.deepEqual(await sharing.status('a.pptx', ask('a.pptx')), { running: true, slide: 5 })
  assert.equal(asked.length, 0)
})

test('指令送出後，之前查到的舊狀態立刻作廢', async () => {
  const { sharing, asked, pending, ask } = setup()
  const before = sharing.status('a.pptx', ask('a.pptx'))
  pending[0].resolve({ running: true, slide: 2 })
  await before
  let finish
  const command = sharing.command('a.pptx', () => new Promise((resolve) => { finish = resolve }))
  const during = sharing.status('a.pptx', ask('a.pptx'))
  assert.equal(asked.length, 2, '指令還在執行：不能回翻頁前的頁碼')
  finish({ running: true, slide: 3 })
  await command
  pending[1].resolve({ running: true, slide: 3 })
  await during
  assert.deepEqual(await sharing.status('a.pptx', ask('a.pptx')), { running: true, slide: 3 })
  assert.equal(asked.length, 2)
})

test('指令執行前就送出的查詢比較舊：它的結果不會蓋掉指令回傳的狀態', async () => {
  const { sharing, pending, ask } = setup()
  const stale = sharing.status('a.pptx', ask('a.pptx'))
  await sharing.command('a.pptx', async () => ({ running: false }))
  pending[0].resolve({ running: true, slide: 2 })
  await stale
  assert.deepEqual(await sharing.status('a.pptx', ask('a.pptx')), { running: false })
})

test('較早送出的指令比較晚完成：不會蓋掉後一個指令之後的狀態', async () => {
  const { sharing, asked, ask } = setup()
  let finishFirst
  const first = sharing.command('a.pptx', () => new Promise((resolve) => { finishFirst = resolve }))
  const second = sharing.command('a.pptx', async () => ({ running: false }))
  await second
  finishFirst({ running: true, slide: 9 })
  await first
  assert.deepEqual(await sharing.status('a.pptx', ask('a.pptx')), { running: false })
  assert.equal(asked.length, 0)
})

test('查詢失敗不留下結果：每個等待的人都收到錯誤，下一次重新問', async () => {
  const { sharing, asked, pending, ask } = setup()
  const a = sharing.status('a.pptx', ask('a.pptx'))
  const b = sharing.status('a.pptx', ask('a.pptx'))
  pending[0].reject(new Error('PowerPoint 沒有回應'))
  await assert.rejects(a, /沒有回應/)
  await assert.rejects(b, /沒有回應/)
  void sharing.status('a.pptx', ask('a.pptx'))
  assert.equal(asked.length, 2)
})

test('指令失敗時不留下狀態，錯誤照常傳給呼叫的人', async () => {
  const { sharing, asked, ask } = setup()
  await assert.rejects(sharing.command('a.pptx', async () => { throw new Error('翻頁失敗') }), /翻頁失敗/)
  void sharing.status('a.pptx', ask('a.pptx'))
  assert.equal(asked.length, 1)
})

test('另外停掉放映時可以直接讓舊狀態作廢', async () => {
  const { sharing, asked, pending, ask } = setup()
  const first = sharing.status('a.pptx', ask('a.pptx'))
  pending[0].resolve({ running: true })
  await first
  sharing.invalidate('a.pptx')
  void sharing.status('a.pptx', ask('a.pptx'))
  assert.equal(asked.length, 2)
})

test('翻頁前要決定怎麼翻：一定重新問 PowerPoint，不沿用剛查到或正在查的結果', async () => {
  const { sharing, asked, pending, ask } = setup()
  const polled = sharing.status('a.pptx', ask('a.pptx'))
  pending[0].resolve({ running: true, slide: 3 })
  await polled
  // 主持人剛用簡報筆翻到第 4 頁：沿用第 3 頁的舊結果會算錯要翻幾頁
  const decide = sharing.status('a.pptx', ask('a.pptx'), { fresh: true })
  assert.equal(asked.length, 2)
  const again = sharing.status('a.pptx', ask('a.pptx'), { fresh: true })
  assert.equal(asked.length, 3, '還在查的那一次也不共用')
  pending[1].resolve({ running: true, slide: 4 })
  pending[2].resolve({ running: true, slide: 4 })
  assert.deepEqual(await decide, { running: true, slide: 4 })
  await again
  assert.deepEqual(await sharing.status('a.pptx', ask('a.pptx')), { running: true, slide: 4 }, '重新問到的結果給之後的輪詢沿用')
  assert.equal(asked.length, 3)
})
