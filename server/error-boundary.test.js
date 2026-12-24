/**
 * 錯誤攔截畫面：頁面繪製出錯時不能只剩一片空白。
 * 沒有瀏覽器環境，這裡檢查的是「接住錯誤後顯示什麼」與「自動再試幾次」的規則。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { build } from 'esbuild'

const src = (rel) => path.resolve(import.meta.dirname, '../src', rel).replaceAll('\\', '/')
const bundle = await build({
  stdin: {
    contents: `export * from '${src('components/ErrorBoundary.tsx')}'; export { renderToStaticMarkup } from 'react-dom/server'`,
    resolveDir: src(''), loader: 'ts',
  },
  bundle: true, write: false, format: 'iife', globalName: 'app', platform: 'browser', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
/** 計時器由測試控制：記下排了什麼，需要時手動觸發 */
const timers = []
const pendingTimers = () => timers.filter((timer) => !timer.done)
const context = vm.createContext({
  console: { ...console, error: () => {} }, TextEncoder, MessageChannel, queueMicrotask,
  setTimeout: (run, ms) => timers.push({ run, ms, done: false }),
  clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].done = true },
})
vm.runInContext(`${bundle.outputFiles[0].text};globalThis.app = app`, context)
const { ErrorBoundary, nextRetryCount, MAX_AUTO_RETRIES, RETRY_DELAY_MS, STABLE_MS, renderToStaticMarkup } = context.app

function screen(state) {
  const boundary = new ErrorBoundary({ children: '抽獎大螢幕' })
  boundary.state = { ...boundary.state, ...state }
  return renderToStaticMarkup(boundary.render())
}

test('沒有出錯時照常顯示頁面', () => {
  assert.equal(screen({}), '抽獎大螢幕')
})

test('頁面出錯時改顯示說明，不是一片空白', () => {
  const caught = ErrorBoundary.getDerivedStateFromError(new TypeError('Cannot convert object to primitive value'))
  const html = screen({ ...caught, retrying: true })
  assert.match(html, /畫面發生錯誤/)
  assert.match(html, /正在自動恢復/)
  assert.match(html, /Cannot convert object to primitive value/)
  assert.doesNotMatch(html, /抽獎大螢幕/)
  assert.doesNotMatch(html, /<button/, '自動恢復期間不必讓人操作')
})

test('自動恢復沒有成功時，留下重新載入按鈕並說明資料還在', () => {
  const html = screen({ ...ErrorBoundary.getDerivedStateFromError('壞掉了'), retrying: false })
  assert.match(html, /<button[^>]*>重新載入<\/button>/)
  assert.match(html, /中獎記錄都還在/)
  assert.match(html, /壞掉了/, '丟出來的不是 Error 物件時也看得到內容')
})

test('連續出錯只自動再試幾次；正常顯示一段時間後重新計算', () => {
  assert.equal(nextRetryCount(0, Infinity), 1, '第一次出錯：再試')
  assert.equal(nextRetryCount(MAX_AUTO_RETRIES - 1, 2000), MAX_AUTO_RETRIES)
  assert.equal(nextRetryCount(MAX_AUTO_RETRIES, 2000), null, '一直失敗：不再自動嘗試')
  assert.equal(nextRetryCount(MAX_AUTO_RETRIES, STABLE_MS + 1), 1, '恢復後隔很久才又出錯：重新計算')
})

test('接住錯誤後隔一會兒自動重畫；連續失敗就停下來，留給現場的人重新載入', () => {
  const boundary = new ErrorBoundary({ children: '抽獎大螢幕' })
  boundary.setState = (patch) => { boundary.state = { ...boundary.state, ...patch } }
  const fail = () => {
    const error = new Error('壞掉了')
    boundary.setState(ErrorBoundary.getDerivedStateFromError(error))
    boundary.componentDidCatch(error, { componentStack: '' })
  }
  const fire = () => {
    const [timer] = pendingTimers()
    timer.done = true
    timer.run()
  }

  for (let attempt = 1; attempt <= MAX_AUTO_RETRIES; attempt += 1) {
    fail()
    assert.equal(boundary.state.retrying, true)
    assert.deepEqual(pendingTimers().map((timer) => timer.ms), [RETRY_DELAY_MS])
    fire()
    assert.equal(boundary.state.error, null, '時間到就重畫頁面')
    assert.equal(renderToStaticMarkup(boundary.render()), '抽獎大螢幕')
  }

  fail()
  assert.equal(boundary.state.retrying, false)
  assert.equal(pendingTimers().length, 0, '不再自動嘗試')
  assert.match(renderToStaticMarkup(boundary.render()), /重新載入/)
})

test('頁面關閉時取消還沒執行的自動重畫', () => {
  const boundary = new ErrorBoundary({ children: '抽獎大螢幕' })
  boundary.setState = (patch) => { boundary.state = { ...boundary.state, ...patch } }
  boundary.componentDidCatch(new Error('壞掉了'), { componentStack: '' })
  assert.equal(pendingTimers().length, 1)
  boundary.componentWillUnmount()
  assert.equal(pendingTimers().length, 0)
})
