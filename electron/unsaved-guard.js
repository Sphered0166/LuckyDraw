/**
 * 視窗裡有還沒儲存的修改（「獎項設定」改到一半）時，關閉前先問。
 * 頁面用 beforeunload 擋下關閉（src/lib/unsavedGuard.ts）；Electron 不會像瀏覽器那樣自己跳出提示，
 * 不接手的話視窗會關不掉，也沒有任何說明。
 *
 * @param ask    顯示對話框，回傳 'close'（不儲存直接關）或 'stay'（留下來）。參數是視窗與未儲存的說明（可能是空字串）
 * @param waitMs 問頁面有沒有未儲存的修改時最多等多久；頁面沒有回應就當成沒有，不能讓程式關不掉
 */
export function createUnsavedGuard({ ask, waitMs = 1500 }) {
  /** 結束程式前已經問過並決定要關：接下來各視窗關閉時不再問第二次 */
  let confirmed = false

  const PROBE = "typeof window.__luckyNightUnsaved === 'function' ? window.__luckyNightUnsaved() : ''"

  async function summaryOf(win) {
    if (!win || win.isDestroyed()) return ''
    let timer
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(''), waitMs)
    })
    try {
      const text = await Promise.race([win.webContents.executeJavaScript(PROBE), timeout])
      return typeof text === 'string' ? text : ''
    } catch {
      return '' // 頁面已經關閉或出錯：沒有東西可以留
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    /**
     * webContents 的 will-prevent-unload：頁面擋下了關閉或重新整理。
     * 這個事件的 preventDefault 意思是「不理會頁面的阻擋，照樣關閉」。
     */
    onWillPreventUnload(event, win) {
      if (confirmed || ask(win, '') === 'close') event.preventDefault()
    },

    /**
     * 結束整個程式之前呼叫（此時還沒關閉服務）。有視窗還沒儲存就先問；
     * 回傳 false 代表使用者要留下來，程式不能結束。
     */
    async confirmQuit(windows) {
      for (const win of windows) {
        const detail = await summaryOf(win)
        if (detail && ask(win, detail) !== 'close') return false
      }
      confirmed = true
      return true
    },
  }
}
