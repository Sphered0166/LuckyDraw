/**
 * 還沒儲存的修改：關閉視窗或重新整理之前先擋下來提醒。
 * 切換後台的分頁時頁面自己會處理（見 prizeDrafts 的 leaveWithDrafts）；視窗直接關掉時頁面來不及做任何事，只能先擋。
 * 瀏覽器會跳出內建的「要離開嗎」；桌面版由 electron/unsaved-guard.js 接手，改成中文的對話框。
 */

type UnloadEvent = { preventDefault: () => void; returnValue?: unknown }
type UnloadTarget = { addEventListener: (type: 'beforeunload', listener: (event: UnloadEvent) => void) => void }

/** 桌面版結束整個程式前，從視窗上的這個函式問有沒有未儲存的修改 */
export const UNSAVED_PROBE = '__luckyNightUnsaved'

/** 未儲存的說明；傳函式時每次現問，回傳 null 代表現在已經沒有了（例如留著的修改被別處的變更放棄了） */
export type UnsavedMessage = string | (() => string | null)

export type UnsavedGuard = {
  /** 登記（或用 null 取消）一個來源的未儲存說明；同一個來源只留最新的 */
  set: (source: string, message: UnsavedMessage | null) => void
  /** 目前所有未儲存的說明，一行一個；空字串代表沒有 */
  summary: () => string
}

export function createUnsavedGuard(target: UnloadTarget): UnsavedGuard {
  const pending = new Map<string, UnsavedMessage>()
  const summary = () =>
    [...pending.values()]
      .map((message) => (typeof message === 'function' ? message() : message))
      .filter(Boolean)
      .join('\n')
  target.addEventListener('beforeunload', (event) => {
    if (!summary()) return
    event.preventDefault()
    event.returnValue = true // 舊版瀏覽器要設這個才會提醒
  })
  ;(target as unknown as Record<string, unknown>)[UNSAVED_PROBE] = summary
  return {
    set: (source, message) => {
      if (message) pending.set(source, message)
      else pending.delete(source)
    },
    summary,
  }
}

let guard: UnsavedGuard | null = null

/** 頁面用的：登記或取消這個視窗的未儲存說明 */
export function setUnsaved(source: string, message: UnsavedMessage | null): void {
  guard ??= createUnsavedGuard(window as unknown as UnloadTarget)
  guard.set(source, message)
}
