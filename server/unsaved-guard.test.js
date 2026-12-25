/**
 * 還沒儲存的修改（獎項設定改到一半）在關閉視窗、重新整理之前要先擋下來提醒；
 * 沒有修改時不能擋，否則視窗會關不掉。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createUnsavedGuard } from '../src/lib/unsavedGuard.ts'

function page() {
  const listeners = []
  const target = { addEventListener: (type, fn) => listeners.push([type, fn]) }
  /** 模擬關閉視窗：回傳頁面有沒有擋下來 */
  const close = () => {
    const event = { prevented: false, returnValue: undefined, preventDefault() { this.prevented = true } }
    for (const [type, fn] of listeners) if (type === 'beforeunload') fn(event)
    return event.prevented
  }
  return { target, close }
}

test('沒有未儲存的修改：關閉視窗不會被擋下', () => {
  const { target, close } = page()
  const guard = createUnsavedGuard(target)
  assert.equal(close(), false)
  assert.equal(guard.summary(), '')
})

test('有未儲存的修改：關閉前擋下，並說得出是哪裡沒存；存好或還原之後放行', () => {
  const { target, close } = page()
  const guard = createUnsavedGuard(target)
  guard.set('prizes', '「獎項設定」有 2 個獎項還沒儲存')
  assert.equal(close(), true)
  assert.equal(guard.summary(), '「獎項設定」有 2 個獎項還沒儲存')
  assert.equal(target.__luckyNightUnsaved(), guard.summary(), '桌面版結束程式前會從這裡問')

  guard.set('prizes', '「獎項設定」有 1 個獎項還沒儲存')
  assert.equal(guard.summary(), '「獎項設定」有 1 個獎項還沒儲存', '同一個來源只留最新的說明')

  guard.set('prizes', null)
  assert.equal(close(), false)
  assert.equal(guard.summary(), '')
})

test('多個來源各自登記：都清掉才放行', () => {
  const { target, close } = page()
  const guard = createUnsavedGuard(target)
  guard.set('a', '甲還沒儲存')
  guard.set('b', '乙還沒儲存')
  guard.set('a', null)
  assert.equal(close(), true)
  assert.equal(guard.summary(), '乙還沒儲存')
})


test('說明可以是「現在還有沒有」的函式：留著的修改後來被別處的變更放棄了，就不再擋', () => {
  const { target, close } = page()
  const guard = createUnsavedGuard(target)
  let kept = true
  guard.set('prizes', () => (kept ? '「獎項設定」有修改還沒儲存' : null))
  assert.equal(close(), true)
  assert.equal(guard.summary(), '「獎項設定」有修改還沒儲存')
  kept = false
  assert.equal(close(), false)
  assert.equal(guard.summary(), '')
})
