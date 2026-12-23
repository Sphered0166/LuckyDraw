/**
 * 抽獎隨機數工具
 * 關鍵點：用 crypto.getRandomValues 而不是 Math.random —— 年會現場沒人希望
 * 被人質疑"是不是寫死的"，密碼學隨機源至少讓結果可被信任。
 */

/** 返回 [0, n) 的均勻隨機整數（無取模偏置） */
export function randomInt(n: number): number {
  if (n <= 0) return 0
  const buf = new Uint32Array(1)
  const limit = 4294967296 - (4294967296 % n)
  let v = 0
  do {
    crypto.getRandomValues(buf)
    v = buf[0]
  } while (v >= limit)
  return v % n
}

/** 無偏洗牌後取前 n 個，不改動入參數組 */
export function sample<T>(list: readonly T[], n: number): T[] {
  const a = [...list]
  const count = Math.max(0, Math.min(n, a.length))
  for (let i = 0; i < count; i++) {
    const j = i + randomInt(a.length - i)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, count)
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export function shortId(): string {
  return uid().slice(0, 8)
}
