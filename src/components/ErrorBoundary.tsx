import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reloadToLatest } from '../lib/buildCheck'

/**
 * 錯誤攔截畫面。
 *
 * 畫面繪製途中只要有一處丟出例外，React 預設會把整棵畫面卸掉，投影出去的就是一片空白。
 * 現場沒有人盯著開發者工具，所以這裡接住錯誤、顯示說明，並自動再試幾次；
 * 仍然不行就留下「重新載入」按鈕。資料都存在電腦上，重新載入不會遺失。
 */

/** 出錯後隔多久自動再試一次 */
export const RETRY_DELAY_MS = 1500
/** 連續失敗時最多自動再試幾次，之後交給現場的人按重新載入 */
export const MAX_AUTO_RETRIES = 2
/** 正常顯示超過這段時間才算恢復；之後再出錯重新計算次數 */
export const STABLE_MS = 15000

/** 這次出錯要不要自動再試：回傳再試後的累計次數，null 代表不再自動嘗試 */
export function nextRetryCount(retries: number, msSinceLastError: number): number | null {
  const used = msSinceLastError > STABLE_MS ? 0 : retries
  return used < MAX_AUTO_RETRIES ? used + 1 : null
}

type Props = { children: ReactNode }
type State = { error: Error | null; retries: number; retrying: boolean }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, retries: 0, retrying: false }
  private timer: ReturnType<typeof setTimeout> | undefined
  private lastErrorAt = 0

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('畫面繪製失敗：', error, info.componentStack)
    const now = Date.now()
    const next = nextRetryCount(this.state.retries, now - this.lastErrorAt)
    this.lastErrorAt = now
    clearTimeout(this.timer)
    if (next === null) {
      this.setState({ retrying: false })
      return
    }
    this.setState({ retries: next, retrying: true })
    this.timer = setTimeout(() => this.setState({ error: null, retrying: false }), RETRY_DELAY_MS)
  }

  componentWillUnmount() {
    clearTimeout(this.timer)
  }

  render() {
    const { error, retrying } = this.state
    if (!error) return this.props.children
    return (
      <div className="error-screen" role="alert">
        <span className="error-screen-mark" aria-hidden="true">✦</span>
        <h1>畫面發生錯誤</h1>
        <p>
          {retrying
            ? '正在自動恢復，請稍候…'
            : '自動恢復沒有成功。名單與中獎記錄都還在電腦上，重新載入不會遺失。'}
        </p>
        {!retrying && (
          <button type="button" className="btn btn-primary" onClick={reloadToLatest}>
            重新載入
          </button>
        )}
        <small>{error.message || '未知的錯誤'}</small>
      </div>
    )
  }
}
