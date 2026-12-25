import test from 'node:test'
import assert from 'node:assert/strict'
import { createUnsavedGuard } from './unsaved-guard.js'

/** summary：這個視窗回報的未儲存說明；傳入函式可以模擬頁面沒有回應 */
function fakeWindow(summary = '') {
  return {
    destroyed: false,
    isDestroyed() { return this.destroyed },
    webContents: {
      asked: [],
      executeJavaScript(code) {
        this.asked.push(code)
        return typeof summary === 'function' ? summary() : Promise.resolve(summary)
      },
    },
  }
}

function setup(answer) {
  const asked = []
  const guard = createUnsavedGuard({
    ask: (win, detail) => {
      asked.push({ win, detail })
      return answer
    },
    waitMs: 30,
  })
  return { guard, asked }
}

const unloadEvent = () => ({ allowed: false, preventDefault() { this.allowed = true } })

test('關閉視窗時頁面有沒儲存的修改：先問；選擇留下就不關，選擇關閉才放行', () => {
  const stay = setup('stay')
  const win = fakeWindow()
  let event = unloadEvent()
  stay.guard.onWillPreventUnload(event, win)
  assert.equal(event.allowed, false)
  assert.equal(stay.asked.length, 1)
  assert.equal(stay.asked[0].win, win)

  const close = setup('close')
  event = unloadEvent()
  close.guard.onWillPreventUnload(event, win)
  assert.equal(event.allowed, true)
})

test('結束程式：有視窗還沒儲存就先問一次，選擇留下就不結束，也不會動到其他東西', async () => {
  const { guard, asked } = setup('stay')
  const clean = fakeWindow('')
  const dirty = fakeWindow('「獎項設定」有 2 個獎項還沒儲存')
  assert.equal(await guard.confirmQuit([clean, dirty]), false)
  assert.deepEqual(asked.map((a) => [a.win, a.detail]), [[dirty, '「獎項設定」有 2 個獎項還沒儲存']])

  // 留下來之後再關視窗，還是要問
  const event = unloadEvent()
  guard.onWillPreventUnload(event, dirty)
  assert.equal(event.allowed, false)
})

test('結束程式：確認要關之後，視窗關閉時不再問第二次', async () => {
  const { guard, asked } = setup('close')
  const dirty = fakeWindow('「獎項設定」有 1 個獎項還沒儲存')
  assert.equal(await guard.confirmQuit([dirty]), true)
  assert.equal(asked.length, 1)
  const event = unloadEvent()
  guard.onWillPreventUnload(event, dirty)
  assert.equal(event.allowed, true)
  assert.equal(asked.length, 1)
})

test('結束程式：都沒有未儲存的修改就直接結束，不問', async () => {
  const { guard, asked } = setup('stay')
  assert.equal(await guard.confirmQuit([fakeWindow(''), fakeWindow('')]), true)
  assert.equal(await guard.confirmQuit([]), true)
  assert.equal(asked.length, 0)
})

test('結束程式：視窗已經關掉、頁面出錯或沒有回應時不會卡住，當成沒有未儲存的修改', async () => {
  const { guard, asked } = setup('stay')
  const gone = Object.assign(fakeWindow('不該問到'), { destroyed: true })
  const broken = fakeWindow(() => Promise.reject(new Error('render process gone')))
  const hung = fakeWindow(() => new Promise(() => {}))
  const odd = fakeWindow({ not: 'text' })
  assert.equal(await guard.confirmQuit([gone, broken, hung, odd]), true)
  assert.equal(asked.length, 0)
  assert.equal(gone.webContents.asked.length, 0)
})
