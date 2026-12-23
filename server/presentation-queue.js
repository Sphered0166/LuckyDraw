/** PowerPoint 的 COM 呼叫必須序列，避免多個後台/狀態輪詢同時建立放映。 */
export function createPresentationQueue() {
  let pending = Promise.resolve()
  return (command) => {
    const result = pending.then(command)
    pending = result.catch(() => {})
    return result
  }
}
