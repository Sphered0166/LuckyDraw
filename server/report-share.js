/**
 * 中獎名單的手機下載分享：預設關閉，由這台電腦在「中獎記錄」頁開啟。
 *
 * 分享碼和手機遙控的配對碼是兩回事：拿到名單下載連結的人不能遙控抽獎，
 * 鎖定單一手機遙控時，其他手機照樣可以下載名單。分享碼只能讀中獎名單，其他資料一律讀不到。
 * 只存在記憶體：重新啟動程式後回到關閉，分享碼也會換新。
 * 關閉時分享碼一併作廢：下載頁告訴對方「連結不能用了」，之後再開啟也不能讓舊連結復活。
 */

import crypto from 'node:crypto'

const newKey = () => crypto.randomBytes(16).toString('hex')

let enabled = false
let key = newKey()

export function getReportShare() {
  return { enabled, key }
}

/** @param {{ enabled?: unknown, reset?: unknown }} input reset：換一組分享碼，先前發出去的連結與 QR Code 全部失效 */
export function setReportShare(input = {}) {
  const closing = enabled && input?.enabled === false
  if (typeof input?.enabled === 'boolean') enabled = input.enabled
  if (input?.reset === true || closing) key = newKey()
  return getReportShare()
}

/** 分享開著、而且分享碼正確 */
export function isShareKey(candidate) {
  if (!enabled || typeof candidate !== 'string') return false
  const a = Buffer.from(candidate, 'utf8')
  const b = Buffer.from(key, 'utf8')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
