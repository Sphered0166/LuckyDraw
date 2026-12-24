/** 定期查詢：上一次還沒有結果就不發下一次，慢的查詢才不會越疊越多。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { sameClick, startPolling } from '../src/lib/polling.ts'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, message, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return
    await wait(5)
  }
  assert.fail(`逾時：${message}`)
}

test('上一次查詢還沒有結果時，不會發下一次', async () => {
  const finish = []
  const stop = startPolling(() => new Promise((resolve) => finish.push(resolve)), 5)
  assert.equal(finish.length, 1, '馬上查第一次')
  await wait(80) // 遠超過間隔
  assert.equal(finish.length, 1, '第一次還沒結束，不能疊上第二次')
  finish[0]()
  await until(() => finish.length === 2, '第一次結束後才查第二次')
  await wait(80)
  assert.equal(finish.length, 2)
  stop()
  finish[1]()
})

test('停止後不再查', async () => {
  let calls = 0
  const stop = startPolling(async () => { calls += 1 }, 5)
  await until(() => calls >= 3, '持續查詢')
  stop()
  const seen = calls
  await wait(80)
  assert.equal(calls, seen)
})

test('某一次查詢失敗，之後照常繼續', async () => {
  let calls = 0
  const stop = startPolling(async () => {
    calls += 1
    if (calls === 1) throw new Error('PowerPoint 沒有回應')
  }, 5)
  await until(() => calls >= 2, '失敗後繼續查')
  stop()
})

test('某一次查詢一直沒有結果（例如手機斷線）：等一段時間後照常查下一次', async () => {
  let calls = 0
  const stop = startPolling(() => {
    calls += 1
    return calls === 1 ? new Promise(() => {}) : Promise.resolve()
  }, 5, { stuckAfterMs: 40 })
  await wait(20)
  assert.equal(calls, 1, '還沒超過等候上限')
  await until(() => calls >= 3, '放棄等候後繼續查')
  stop()
  const seen = calls
  await wait(80)
  assert.equal(calls, seen, '停止後不再查')
})

test('動畫進度沒有變時視為相同，畫面不必重畫', () => {
  assert.equal(sameClick(null, null), true)
  assert.equal(sameClick({ index: 1, count: 3 }, { index: 1, count: 3 }), true)
  assert.equal(sameClick({ index: 1, count: 3 }, { index: 2, count: 3 }), false)
  assert.equal(sameClick({ index: 1, count: 3 }, { index: 1, count: 4 }), false)
  assert.equal(sameClick(null, { index: 0, count: 0 }), false)
})
