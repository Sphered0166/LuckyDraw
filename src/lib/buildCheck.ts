/**
 * 版本哨兵。
 *
 * 為什麼需要：這是個 SPA，開啟後**不會自己重新載入**。程式碼改完重新建置之後，
 * 已經開著的分頁仍然跑著舊 JS —— 使用者看到的是舊行為，很容易被當成
 * 「功能沒生效」「點了沒反應」。這個專案裡已經因此誤判過好幾次，
 * 所以讓頁面自己發現「伺服器端發布的 bundle 已經不是我正在跑的那個」。
 *
 * 做法：頁面記下自己載入的 bundle 檔名，定期問伺服器端現在發布的是哪個，
 * 不一致就回撥通知（由 App 彈出重新整理提示）。
 */

/** 目前頁面實際載入的 bundle 檔名，如 `index-DfhuQL-O.js` */
function loadedBundle(): string {
  const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'))
  for (const s of scripts) {
    const m = (s.getAttribute('src') || '').match(/(index-[A-Za-z0-9_-]+\.js)/)
    if (m) return m[1]
  }
  return ''
}

export type BuildWatchOptions = {
  /** 檢查間隔，預設 20 秒 */
  intervalMs?: number
  /** 發現伺服器端已發布新版本時呼叫（可能多次觸發，呼叫方自行去重） */
  onOutdated: () => void
}

/**
 * 開始監視建置版本，返回停止函式。
 *
 * 安全備援：拿不到自己的 bundle 名（開發模式 / 非建置產物）時直接不做事，
 * 伺服器端不返回 build（dev 下 dist 不存在）時也靜默。
 */
export function watchBuild({ intervalMs = 20000, onOutdated }: BuildWatchOptions): () => void {
  const mine = loadedBundle()
  if (!mine) return () => {}

  let stopped = false

  const check = async () => {
    if (stopped) return
    try {
      const res = await fetch('/api/health', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { build?: string }
      if (stopped) return
      if (data.build && data.build !== mine) onOutdated()
    } catch {
      /* 網路抖動忽略，下次再查 */
    }
  }

  void check()
  const timer = setInterval(check, intervalMs)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}

/**
 * 重新載入到最新版本。
 *
 * 不直接用 `location.reload()`：那只會重發目前位址，個別瀏覽器/代理可能仍拿
 * 快取的 index.html。帶一個一次性查詢參數可以確保拿到剛建置的產物
 * （hash 路由不受影響，因為 hash 部分會原樣保留）。
 */
export function reloadToLatest(): void {
  const url = new URL(window.location.href)
  url.searchParams.set('v', String(Date.now()))
  window.location.replace(url.toString())
}
