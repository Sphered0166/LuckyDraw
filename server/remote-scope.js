/**
 * 遙控裝置（手機等非本機連線）可以寫入的範圍。
 *
 * 配對碼是所有手機共用的，而且在區域網路上以明文傳送；拿到它不應該等於拿到整個後台。
 * 遙控只需要兩件事：
 *   - 切換獎項、本輪人數與流程目前的位置；
 *   - 由它發起抽獎時，把這一輪的得主寫進中獎記錄。
 * 名單、獎項、其他設定、流程的內容與整份中獎記錄，只能由執行本程式的電腦修改。
 *
 * 不在範圍內的欄位不寫入，並列在回應的 ignored；用戶端看到後會改回電腦上的資料。
 * 這裡刻意不回錯誤碼：用戶端遇到寫入失敗會保留本地內容不斷重試，反而卡住那支手機。
 */

import { findFlowStep } from './flow-steps.js'
import { canTake, giftPool, winLimit } from './rules.js'

const MAX_BATCH = 10000
const MAX_SLIDE_INDEX = 10000
const MAX_ID_LENGTH = 100
/** 一次請求最多帶幾筆得主：正常是一兩輪，離線補送也到不了這個數字 */
const MAX_APPENDED_RECORDS = 5000
/** 設定檔沒寫「每輪人數上限」時的預設值，和前端一致 */
const DEFAULT_BATCH_MAX = 30
const MAX_TIME_LENGTH = 40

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

/** 開獎時間只留標準格式；看不懂或夾帶其他文字的，改用收到的時間 */
function normalizedTime(value) {
  const parsed = typeof value === 'string' && value.length <= MAX_TIME_LENGTH ? Date.parse(value) : NaN
  return new Date(Number.isNaN(parsed) ? Date.now() : parsed).toISOString()
}

const batchLimit = (data) => Math.max(1, Math.floor(Number(data.settings.draw?.batchMax) || DEFAULT_BATCH_MAX))

/**
 * 檢查一筆得主，回傳要寫入的記錄；不合規則時回傳 null。
 * 姓名、部門、獎項名稱與獎品一律取電腦上的資料，不採用對方傳來的文字。
 */
function checkRecord(record, data) {
  const person = data.people.find((item) => item.id === record.person?.id)
  const prize = data.prizes.find((item) => item.id === record.prizeId)
  if (!person || !prize || !canTake(person, prize)) return null
  if (data.records.filter((item) => item.person?.id === person.id).length >= winLimit(data)) return null

  const gifts = giftPool(data, [prize.id])
  const gift = prize.giftItems?.length ? gifts.find((item) => item.giftId === record.giftId) : gifts[0]
  if (!gift) return null // 名額已滿，或多種獎品裡的那一項已經抽完

  return {
    id: record.id,
    person: { ...person },
    prizeId: prize.id,
    prizeName: prize.name,
    gift: gift.gift,
    ...(gift.giftId ? { giftId: gift.giftId } : {}),
    round: record.round,
    time: normalizedTime(record.time),
  }
}

/**
 * 一輪整批檢查，不合規則就整輪不採用：
 * 一輪只抽一個獎項、人數不超過「每輪人數上限」、記錄代號不重複，
 * 而且每一筆都要在前面幾筆已算進去的情況下仍然合規。
 */
function checkRound(list, data) {
  if (list.length > batchLimit(data) || list.some((record) => record.prizeId !== list[0].prizeId)) return null
  const usedIds = new Set(data.records.map((record) => record.id))
  let records = data.records
  const accepted = []
  for (const record of list) {
    const checked = usedIds.has(record.id) ? null : checkRecord(record, { ...data, records })
    if (!checked) return null
    usedIds.add(checked.id)
    accepted.push(checked)
    records = [...records, checked]
  }
  return accepted
}

/** 把送來的記錄分成：已經存在的（原樣放行）、各輪新得主、格式不對而要整輪拒絕的 */
function sortIncoming(incoming, data, reservedRounds) {
  const knownIds = new Set(data.records.map((record) => record.id))
  const knownRounds = new Set(data.records.map((record) => record.round))
  const reserved = new Set(reservedRounds)
  const passthrough = []
  const rounds = new Map()
  const rejected = new Set()
  for (const record of incoming) {
    const valid = record && typeof record === 'object' && isId(record.id) && isId(record.round)
    if (!valid || reserved.has(record.round)) {
      if (isId(record?.round)) rejected.add(record.round)
    } else if (knownIds.has(record.id) || knownRounds.has(record.round)) {
      passthrough.push({ id: record.id, round: record.round })
    } else if (rounds.has(record.round)) {
      rounds.get(record.round).push(record)
    } else {
      rounds.set(record.round, [record])
    }
  }
  return { passthrough, rounds, rejected }
}

function scopeAppendedRecords(incoming, data, reservedRounds) {
  // 重送的記錄、同一輪已由別台開出：原樣交給 writeSections，它不會寫入，並照原本的方式回報
  const { passthrough, rounds, rejected } = sortIncoming(incoming, data, reservedRounds)

  let records = data.records
  const accepted = []
  for (const [round, list] of rounds) {
    const checked = rejected.has(round) ? null : checkRound(list, { ...data, records })
    if (!checked) {
      rejected.add(round)
      continue
    }
    accepted.push(...checked)
    records = [...records, ...checked]
  }
  return { records: [...passthrough, ...accepted], rejectedRounds: [...rejected] }
}

/**
 * 把遙控裝置送來的變更縮到允許的範圍。
 * @param patch 用戶端送來的內容
 * @param data  readAll() 讀到的目前資料
 * @param reservedRounds 伺服器自己保留的輪次代號（接力抽獎進行中的回合），遙控裝置不能寫入
 * @returns {{ patch: object, ignored: string[], rejectedRounds: string[] }}
 */
export function scopeRemotePatch(patch, data, reservedRounds = []) {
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
    const result = scopeAppendedRecords(patch.appendRecords, data, reservedRounds)
    scoped.appendRecords = result.records
    rejectedRounds = result.rejectedRounds
  } else if (patch.appendRecords !== undefined) {
    ignored.push('appendRecords')
  }

  return { patch: scoped, ignored, rejectedRounds }
}
