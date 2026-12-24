/** 一次查詢最多等多久：比正常的查詢久得多，只用來認出不會有結果的請求 */
const DEFAULT_STUCK_AFTER_MS = 15000

/**
 * 定期執行一件工作，回傳停止函式。
 *
 * 馬上執行第一次，之後每次都等上一次結束再隔 intervalMs。
 * 不用 setInterval：工作比間隔慢時（例如每次都要啟動 PowerShell 問 PowerPoint），
 * 它會讓還沒結束的查詢越疊越多。
 *
 * 某一次遲遲沒有結果（手機斷線、鎖屏時送出的請求可能很久才失敗）就不再等它，
 * 超過 stuckAfterMs 後照常查下一次，否則整個查詢會跟著停擺。
 */
export function startPolling(
  task: () => Promise<void>,
  intervalMs: number,
  { stuckAfterMs = DEFAULT_STUCK_AFTER_MS }: { stuckAfterMs?: number } = {},
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined

  const run = () => {
    let moved = false
    const scheduleNext = () => {
      if (moved) return
      moved = true
      clearTimeout(watchdog)
      if (!stopped) timer = setTimeout(run, intervalMs)
    }
    watchdog = setTimeout(scheduleNext, stuckAfterMs)
    // 單次失敗由 task 自己處理與顯示；這裡只確保之後還會繼續查
    void task()
      .catch(() => {})
      .then(scheduleNext)
  }
  run()

  return () => {
    stopped = true
    clearTimeout(timer)
    clearTimeout(watchdog)
  }
}

export type ClickProgress = { index: number; count: number } | null

/** 動畫進度（第幾下 / 共幾下）是否相同；相同就沿用原本的物件，畫面不必重畫 */
export function sameClick(a: ClickProgress, b: ClickProgress): boolean {
  if (a === null || b === null) return a === b
  return a.index === b.index && a.count === b.count
}
