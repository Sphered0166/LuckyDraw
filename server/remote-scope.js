/**
 * 遙控裝置（手機等非本機連線）可以寫入的範圍。
 *
 * 配對碼是所有手機共用的，而且在區域網路上以明文傳送；拿到它不應該等於拿到整個後台。
 * 遙控只能切換獎項、本輪人數與流程目前的位置。
 * 名單、獎項、其他設定、流程的內容與中獎記錄，只能由執行本程式的電腦修改——
 * 抽獎也一樣：手機只送出「開始／停止」，得主由電腦上的視窗抽出並寫入（見 src/store/live.ts）。
 * 電腦無從確認手機送來的得主真的是隨機抽出來的，所以一筆都不收。
 *
 * 不在範圍內的欄位不寫入，並列在回應的 ignored / rejectedRounds；用戶端看到後會改回電腦上的資料。
 * 這裡刻意不回錯誤碼：用戶端遇到寫入失敗會保留本地內容不斷重試，反而卡住那支手機。
 */

import { findFlowStep } from './flow-steps.js'

const MAX_BATCH = 10000
const MAX_SLIDE_INDEX = 10000
const MAX_ID_LENGTH = 100
/** 一次請求最多帶幾筆記錄，超過就整批不看 */
const MAX_APPENDED_RECORDS = 5000

const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
const isIntegerBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max

/** 各項設定的檢查；回傳要寫入的值，undefined 代表不接受 */
const REMOTE_SETTINGS = {
  selectedPrizeId: (value, data) => (data.prizes.some((prize) => prize.id === value) ? value : undefined),
  batch: (value) => (isIntegerBetween(value, 1, MAX_BATCH) ? value : undefined),
  // 只採用「現在播到哪一步、第幾頁」，流程有哪些環節以電腦上存的為準
  flow: (value, data) => {
    if (!value || typeof value !== 'object') return undefined
    const current = data.settings.flow ?? { steps: [], activeStepId: null, slideIndex: 0 }
    const activeStepId = value.activeStepId ?? null
    if (activeStepId !== null && !findFlowStep(current, data.prizes, activeStepId)) return undefined
    const slideIndex = isIntegerBetween(value.slideIndex, 0, MAX_SLIDE_INDEX) ? value.slideIndex : 0
    return { ...current, activeStepId, slideIndex }
  },
}

function scopeSettings(input, data) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { settings: null, ignored: ['settings'] }
  const settings = {}
  const ignored = []
  for (const [key, value] of Object.entries(input)) {
    const accepted = Object.hasOwn(REMOTE_SETTINGS, key) ? REMOTE_SETTINGS[key](value, data) : undefined
    if (accepted === undefined) ignored.push(`settings.${key}`)
    else settings[key] = accepted
  }
  return { settings: Object.keys(settings).length ? settings : null, ignored }
}

/**
 * 遙控裝置送來的中獎記錄一律不寫入。
 * 電腦上已經有的（重送、或同一輪已由電腦開出）原樣交給 writeSections：它不會寫入，並照原本的方式回報；
 * 其餘的輪次列為被退回。
 */
function scopeAppendedRecords(incoming, data) {
  const knownIds = new Set(data.records.map((record) => record.id))
  const knownRounds = new Set(data.records.map((record) => record.round))
  const passthrough = []
  const rejected = new Set()
  for (const record of incoming) {
    if (!isId(record?.round)) continue
    if (isId(record.id) && (knownIds.has(record.id) || knownRounds.has(record.round))) {
      passthrough.push({ id: record.id, round: record.round })
    } else {
      rejected.add(record.round)
    }
  }
  return { records: passthrough, rejectedRounds: [...rejected] }
}

/**
 * 把遙控裝置送來的變更縮到允許的範圍。
 * @param patch 用戶端送來的內容
 * @param data  readAll() 讀到的目前資料
 * @returns {{ patch: object, ignored: string[], rejectedRounds: string[] }}
 */
export function scopeRemotePatch(patch, data) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { patch: {}, ignored: [], rejectedRounds: [] }

  const ignored = Object.keys(patch).filter((key) => key !== 'settings' && key !== 'appendRecords')
  const scoped = {}

  if (patch.settings !== undefined) {
    const result = scopeSettings(patch.settings, data)
    ignored.push(...result.ignored)
    if (result.settings) scoped.settings = result.settings
  }

  let rejectedRounds = []
  if (Array.isArray(patch.appendRecords) && patch.appendRecords.length <= MAX_APPENDED_RECORDS) {
    const result = scopeAppendedRecords(patch.appendRecords, data)
    scoped.appendRecords = result.records
    rejectedRounds = result.rejectedRounds
  } else if (patch.appendRecords !== undefined) {
    ignored.push('appendRecords')
  }

  return { patch: scoped, ignored, rejectedRounds }
}
