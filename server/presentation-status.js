/**
 * 放映狀態的共用。
 *
 * 問一次 PowerPoint 的放映狀態就要啟動一個 PowerShell。控制台與每支手機在放映期間
 * 各自每隔幾秒查一次，照單全收的話電腦會不停地啟動 PowerShell，翻頁指令還得排在它們後面。
 * 所以同一份簡報：
 *   - 已經有查詢在進行，就共用那一次的結果；
 *   - 剛查過（ttlMs 內），直接沿用；
 *   - 翻頁、開始、暫停等指令本身會回傳狀態，那就是最新的，之後的查詢直接沿用；
 *   - 指令一送出，之前查到的狀態立刻作廢，不會回報翻頁前的頁碼。
 * 例外是翻頁前用來決定「下一步還是跳頁」的那一次讀取（fresh）：主持人可能剛用簡報筆翻過頁，
 * 沿用舊結果會算錯要翻到哪裡，所以一定重新問。
 */

/** 查到的狀態可以沿用多久；比各裝置的查詢間隔（1.8 秒）短，每一輪查詢最多問 PowerPoint 一次 */
export const STATUS_TTL_MS = 1500

export function createStatusSharing({ ttlMs = STATUS_TTL_MS, now = Date.now } = {}) {
  /** @type {Map<string, { promise: Promise<object>, at: number | null }>} at 為 null 代表還沒有結果 */
  const latest = new Map()
  /** 每份簡報送出過幾個指令；用來認出「比較晚完成、其實比較舊」的結果 */
  const commands = new Map()

  const isFresh = (entry) => entry.at === null || now() - entry.at < ttlMs

  return {
    /** 查詢狀態；query 只在真的需要問 PowerPoint 時才會被呼叫。fresh 為 true 時一定重新問 */
    status(source, query, { fresh = false } = {}) {
      const known = latest.get(source)
      if (!fresh && known && isFresh(known)) return known.promise

      const entry = { promise: null, at: null }
      entry.promise = query().then(
        (status) => {
          if (latest.get(source) === entry) entry.at = now()
          return status
        },
        (error) => {
          if (latest.get(source) === entry) latest.delete(source)
          throw error
        },
      )
      latest.set(source, entry)
      return entry.promise
    },

    /** 執行會改變放映的指令；它回傳的狀態成為最新狀態 */
    async command(source, run) {
      const order = (commands.get(source) ?? 0) + 1
      commands.set(source, order)
      latest.delete(source)
      const status = await run()
      // 之後又送出別的指令時，這份結果已經過時，不留
      if (commands.get(source) === order) latest.set(source, { promise: Promise.resolve(status), at: now() })
      return status
    },

    /** 放映被別的途徑改變（例如切回抽獎時順手暫停）：之前查到的狀態作廢 */
    invalidate(source) {
      commands.set(source, (commands.get(source) ?? 0) + 1)
      latest.delete(source)
    },
  }
}
