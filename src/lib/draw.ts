/**
 * 抽獎演算法：部門保底（小部門規模自適應合併） + 一至四等獎少中獎部門平滑反比提權
 *
 * 1. 小部門自動合併（閾值規模自適應：max(5, round(平均部門人數 × 20%))）：
 *    人數過少的部門若按獨立部門保底，前幾輪低獎項幾乎必中、很快全員出局。
 *    小規模年會（≤ ~350 人）閾值為 5 人；千人及以上規模時閾值隨平均部門人數同比例提高，
 *    將零散小部門自動拼湊為 1 個「小部門聯合組」參與保底（合併後達到閾值才佔 1 個保底席位）。
 *
 * 2. 部門全覆蓋保底（名額 ≥ 合併後有效分組數）：
 *    先給每個分組各隨機留 1 個名額，其餘名額再在全體裡隨機分配，最後整體洗牌。
 *
 * 3. 一至四等獎平滑反比自適應提權（特等獎不提權，保持純隨機）：
 *    名額不足以全覆蓋時，按分組數自適應選出累計中獎人數最少的 k 個分組（4 ~ 10 組，約 35%），
 *    按「(池內平均分組人數 / 目前分組剩餘人數)^0.75」平滑計算倍率（區間 1.0× ~ 3.0×）：
 *    人數越少的部門提權倍率越高（封頂 3.0×），
 *    人數達到或超過均值的大部門保持基準 1.0×（不提權也不反向降權）。
 */

import type { Person, Prize, WinRecord } from '../store/types'
import { randomInt, sample } from './random.ts'

/** 小部門自動合併的基礎人數下限（小規模年會嚴格小於 5 人即合併） */
export const SMALL_DEPT_THRESHOLD = 5
/** 小部門合併閾值佔原始平均部門人數的比例（規模放大時保持等比尺度不變） */
export const SMALL_DEPT_AVG_RATIO = 0.2
/** 合併小部門使用的內部鍵名 */
export const MERGED_SMALL_DEPT_KEY = '__small_depts__'
/** 合併小部門展示名稱 */
export const MERGED_SMALL_DEPT_LABEL = '小部門聯合組'
/** 觸發少中獎部門提權的常規獎項檔數（一、二、三、四等獎，不含特等獎） */
export const TOP_PRIZE_BOOST_COUNT = 4
/** 提權覆蓋的最少中獎分組基礎下限（小規模預設 4 組） */
export const BOOST_LEAST_GROUP_COUNT = 4
/** 大規模多部門時提權覆蓋分組數上限 */
export const BOOST_MAX_GROUP_COUNT = 10
/** 提權覆蓋分組數佔活躍分組數的比例 */
export const BOOST_GROUP_RATIO = 0.35
/** 自適應倍率下限（1.0× 基準：大部門入選最少組時保持中性，不提權也不反向降權） */
export const BOOST_MIN_MULTIPLIER = 1.0
/** 自適應倍率上限（小/中部門單人權重封頂 3.0×，防止千人偏態場景過度傾斜） */
export const BOOST_MAX_MULTIPLIER = 3.0
/** 平滑反比曲線指數（0.75 次冪，在大規模長尾下保留清晰梯度且避免大面積觸頂） */
export const BOOST_CURVE_EXPONENT = 0.75
/** 相容預設參考倍率匯出 */
export const BOOST_WEIGHT_MULTIPLIER = 2
/** 定點整數權重縮放因子（1.00× = 100），確保密碼學整數抽樣零浮點偏差 */
const WEIGHT_PRECISION = 100

/**
 * 計算目前名單的規模自適應小部門合併閾值：
 * 基準下限 5 人；人多時按原始平均部門人數的 20% 線性擴充，保持規模等比不變性。
 */
export function smallDeptThresholdOf(basePeople: readonly Person[]): number {
  const deptCounts = new Map<string, number>()
  let totalWithDept = 0
  for (const p of basePeople) {
    const key = deptNameOf(p)
    if (!key) continue
    deptCounts.set(key, (deptCounts.get(key) ?? 0) + 1)
    totalWithDept++
  }
  if (deptCounts.size === 0) return SMALL_DEPT_THRESHOLD
  const avgDeptSize = totalWithDept / deptCounts.size
  return Math.max(SMALL_DEPT_THRESHOLD, Math.round(avgDeptSize * SMALL_DEPT_AVG_RATIO))
}

/**
 * 計算少中獎提權覆蓋的分組個數：
 * 基準 4 組；活躍分組增多時按約 35% 自適應擴充，上限 10 組。
 */
export function boostGroupCountOf(activeGroupCount: number): number {
  if (activeGroupCount <= BOOST_LEAST_GROUP_COUNT) return BOOST_LEAST_GROUP_COUNT
  return Math.min(
    BOOST_MAX_GROUP_COUNT,
    Math.max(BOOST_LEAST_GROUP_COUNT, Math.round(activeGroupCount * BOOST_GROUP_RATIO)),
  )
}

/**
 * 平滑反比自適應倍率：人數越少倍率越高，大部門保持 1.0× 中性不降權。
 * 公式：clamp((平均分組人數 / 目前組剩餘人數)^0.75, 1.0, 3.0)
 */
export function adaptiveBoostMultiplier(groupSize: number, avgGroupSize: number): number {
  if (groupSize <= 0 || avgGroupSize <= 0) return BOOST_MIN_MULTIPLIER
  const raw = Math.pow(avgGroupSize / groupSize, BOOST_CURVE_EXPONENT)
  const clamped = Math.max(BOOST_MIN_MULTIPLIER, Math.min(BOOST_MAX_MULTIPLIER, raw))
  return Math.round(clamped * WEIGHT_PRECISION) / WEIGHT_PRECISION
}

const GRAND_PRIZE_RE = /特等|終極|终极|至尊|頭等|头等|grand/i
const LOWER_TIER_RE = /(?:[五六七八九十]|[5-9]|1\d)\s*等/
const TIER_1_TO_4_RE = /[一二三四1234]等/
const TIER_2_TO_4_RE = /[二三四234]等/

/**
 * 判斷某個獎項是否屬於「一至四等獎」提權範圍。
 * - 特等獎（含終極/至尊/頭等）始終返回 false，保持純隨機公平；
 * - 顯式命名的「五等獎及以下」始終返回 false（即使獎項列表按從低到高錄入也不會誤判）；
 * - 顯式命名的「一等獎 ~ 四等獎」返回 true；
 * - 其它自訂名稱時，剔除特等獎後排在前 4 位的獎項返回 true。
 */
export function isBoostEligiblePrize(
  prizes: readonly Pick<Prize, 'id' | 'name'>[],
  prizeId: string,
): boolean {
  const prize = prizes.find((p) => p.id === prizeId)
  if (!prize) return false
  const name = (prize.name ?? '').trim()
  if (GRAND_PRIZE_RE.test(name)) return false
  if (LOWER_TIER_RE.test(name)) return false
  if (TIER_1_TO_4_RE.test(name)) return true
  const nonGrand = prizes.filter((p) => !GRAND_PRIZE_RE.test((p.name ?? '').trim()))
  const idx = nonGrand.findIndex((p) => p.id === prizeId)
  return idx >= 0 && idx < TOP_PRIZE_BOOST_COUNT
}

/**
 * 判斷某個獎項是否啟用「同獎項不允許重複抽出同一部門」（二、三、四等獎）。
 * - 特等獎與一等獎不限制（一等獎通常僅 1 人）；
 * - 顯式命名的「五等獎及以下」始終返回 false；
 * - 顯式命名的「二等獎 / 三等獎 / 四等獎」返回 true；
 * - 自訂名稱時，剔除特等獎後排在第 2~4 位（索引 1~3）的獎項返回 true。
 */
export function isUniqueDeptPrize(
  prizes: readonly Pick<Prize, 'id' | 'name'>[],
  prizeId: string,
): boolean {
  const prize = prizes.find((p) => p.id === prizeId)
  if (!prize) return false
  const name = (prize.name ?? '').trim()
  if (GRAND_PRIZE_RE.test(name)) return false
  if (LOWER_TIER_RE.test(name)) return false
  if (TIER_2_TO_4_RE.test(name)) return true
  if (TIER_1_TO_4_RE.test(name)) return false
  const nonGrand = prizes.filter((p) => !GRAND_PRIZE_RE.test((p.name ?? '').trim()))
  const idx = nonGrand.findIndex((p) => p.id === prizeId)
  return idx >= 1 && idx < TOP_PRIZE_BOOST_COUNT
}

export interface MergedDeptPartition {
  /** 參與保底的分組對應（不含合併後仍不足合併閾值的零散小部門） */
  groups: Map<string, Person[]>
  /** 所有有候選人的分組對應（含合併後不足閾值的小部門組，用於統計與提權） */
  allActiveGroups: Map<string, Person[]>
  /** 被判定為小於合併閾值的原始部門集合 */
  smallDeptNames: Set<string>
  /** 目前名單實際生效的小部門合併人數閾值（最少 5 人，大規模按均值的 20% 擴充） */
  smallDeptThreshold: number
  /** 原始非空部門數（目前候選池內） */
  rawDeptCount: number
  /** 合併小部門在目前候選池裡的總人數 */
  mergedSmallCount: number
}

export interface DeptDrawOptions {
  /** 完整人員名單，用於穩定判定小部門合併口徑（省略時回退為 pool） */
  allPeople?: readonly Person[]
  /** 目前整場已中獎記錄，用於一至四等獎統計各分組累計中獎人數 */
  records?: readonly WinRecord[]
  /** 目前獎項是否屬於「一至四等獎」提權範圍（特等獎為 false） */
  isBoostPrize?: boolean
  /** 是否限制同獎項內不允許重複抽出同一原始部門（二、三、四等獎） */
  uniqueDept?: boolean
  /** 目前獎項 ID（配合 uniqueDept，用於分批抽同一獎項時也避開已中獎部門） */
  prizeId?: string
  /** 若顯式指定則覆蓋自適應倍率（省略時預設按平滑反比 1.0× ~ 3.0× 自適應計算） */
  boostMultiplier?: number
}

export interface BoostedGroupDetail {
  label: string
  multiplier: number
}

export interface DeptDrawStrategyInfo {
  rawDeptCount: number
  groupCount: number
  smallDeptNames: string[]
  /** 目前名單生效的小部門合併閾值（至少 5 人） */
  smallDeptThreshold: number
  mergedSmallCount: number
  /** 本場規模下少中獎提權最多覆蓋的分組數（4 ~ 10 組） */
  boostGroupLimit: number
  mode: 'off' | 'coverage' | 'top4-boost' | 'random'
  /** 是否啟用同獎項不重複部門限制（二、三、四等獎） */
  uniqueDept: boolean
  /** mode === 'top4-boost' 時，實際獲得提權（> 1.0×）的分組名稱列表 */
  boostedGroupLabels: string[]
  /** mode === 'top4-boost' 時，各提權分組及其即時自適應倍率 */
  boostedGroups: BoostedGroupDetail[]
  boostMultiplier: number
}

/** 部門名正規化：去掉首尾空白；空部門不參與保底 */
export function deptNameOf(person: Person): string {
  return (person.dept ?? '').trim()
}

/** 按原始部門名把人員分組（只統計填了部門的人） */
export function deptGroups(pool: readonly Person[]): Map<string, Person[]> {
  const groups = new Map<string, Person[]>()
  for (const p of pool) {
    const key = deptNameOf(p)
    if (!key) continue
    const bucket = groups.get(key)
    if (bucket) bucket.push(p)
    else groups.set(key, [p])
  }
  return groups
}

/**
 * 識別名單中人數少於自適應閾值的小部門集合。
 * - 當有 2 個及以上部門低於閾值時全部納入合併集合；
 * - 若僅 1 個部門低於閾值且其本身 ≥ 5 人，保留其獨立部門名（避免把單個 10 人部門改稱“小部門聯合組”）；
 * - 若僅 1 個部門且嚴格小於 5 人，仍記為小部門以便不強佔獨立保底席位。
 */
export function smallDeptSetOf(basePeople: readonly Person[]): Set<string> {
  const counts = new Map<string, number>()
  let totalWithDept = 0
  for (const p of basePeople) {
    const key = deptNameOf(p)
    if (!key) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
    totalWithDept++
  }
  if (counts.size === 0) return new Set()
  const threshold = Math.max(
    SMALL_DEPT_THRESHOLD,
    Math.round((totalWithDept / counts.size) * SMALL_DEPT_AVG_RATIO),
  )
  const candidates: Array<[string, number]> = []
  for (const [dept, count] of counts) {
    if (count < threshold) candidates.push([dept, count])
  }
  const small = new Set<string>()
  if (candidates.length >= 2) {
    for (const [dept] of candidates) small.add(dept)
  } else if (candidates.length === 1 && candidates[0][1] < SMALL_DEPT_THRESHOLD) {
    small.add(candidates[0][0])
  }
  return small
}

/** 取得某人在合併分組口徑下的分組鍵；無部門返回空串 */
export function mergedGroupKeyOf(person: Person, smallDepts: ReadonlySet<string>): string {
  const dept = deptNameOf(person)
  if (!dept) return ''
  return smallDepts.has(dept) ? MERGED_SMALL_DEPT_KEY : dept
}

/** 分組鍵轉展示名 */
export function groupLabelOf(key: string): string {
  return key === MERGED_SMALL_DEPT_KEY ? MERGED_SMALL_DEPT_LABEL : key
}

/**
 * 按規模自適應閾值將小部門自動拼湊為 1 個聯合部門，對候選池分組。
 * - 獨立部門（基準人數 ≥ 閾值）：各自 1 組
 * - 小部門（基準人數 < 閾值）：合併為 MERGED_SMALL_DEPT_KEY
 *   - 合併後總人數 ≥ 閾值時，作為 1 個保底分組參與全覆蓋保底
 *   - 若合併後總人數仍不足閾值（例如全公司只有 1 個 2 人科室），不強制佔保底名額，避免前幾輪被抽光
 */
export function partitionMergedDeptGroups(
  pool: readonly Person[],
  allPeople?: readonly Person[],
): MergedDeptPartition {
  const base = allPeople && allPeople.length > 0 ? allPeople : pool
  const smallDeptThreshold = smallDeptThresholdOf(base)
  const smallDeptNames = smallDeptSetOf(base)
  const rawPoolGroups = deptGroups(pool)

  const groups = new Map<string, Person[]>()
  const allActiveGroups = new Map<string, Person[]>()
  const mergedSmall: Person[] = []

  for (const [dept, members] of rawPoolGroups) {
    if (smallDeptNames.has(dept)) {
      mergedSmall.push(...members)
    } else {
      groups.set(dept, members)
      allActiveGroups.set(dept, members)
    }
  }

  if (mergedSmall.length > 0) {
    allActiveGroups.set(MERGED_SMALL_DEPT_KEY, mergedSmall)
    // 合併後的小部門在基準名單裡滿閾值才分配獨立保底名額
    let baseSmallTotal = 0
    for (const p of base) {
      if (smallDeptNames.has(deptNameOf(p))) baseSmallTotal++
    }
    if (baseSmallTotal >= smallDeptThreshold) {
      groups.set(MERGED_SMALL_DEPT_KEY, mergedSmall)
    }
  }

  return {
    groups,
    allActiveGroups,
    smallDeptNames,
    smallDeptThreshold,
    rawDeptCount: rawPoolGroups.size,
    mergedSmallCount: mergedSmall.length,
  }
}

/** 統計每個合併分組在整場已中獎記錄中的累計中獎人數 */
function countGroupWins(
  records: readonly WinRecord[],
  smallDepts: ReadonlySet<string>,
): Map<string, number> {
  const wins = new Map<string, number>()
  for (const r of records) {
    const key = mergedGroupKeyOf(r.person, smallDepts)
    if (!key) continue
    wins.set(key, (wins.get(key) ?? 0) + 1)
  }
  return wins
}

/**
 * 選出候選池中累計中獎人數最少的 k 個合併分組。
 * - 若沒有任何中獎記錄，或所有活躍分組的中獎人數完全相同，返回空集合（不傾斜）。
 * - 若第 k 名存在並列，使用密碼學隨機打散並列項（`deterministic = true` 時按名稱排序供 UI 穩定展示）。
 */
function pickLeastWinningGroups(
  activeGroups: ReadonlyMap<string, Person[]>,
  records: readonly WinRecord[],
  smallDepts: ReadonlySet<string>,
  count = BOOST_LEAST_GROUP_COUNT,
  deterministic = false,
): string[] {
  if (records.length === 0 || activeGroups.size <= count) return []
  const wins = countGroupWins(records, smallDepts)
  const keys = [...activeGroups.keys()]
  const values = keys.map((k) => wins.get(k) ?? 0)
  const minW = Math.min(...values)
  const maxW = Math.max(...values)
  if (minW === maxW) return []

  const ordered = deterministic ? [...keys].sort() : sample(keys, keys.length)
  ordered.sort((a, b) => (wins.get(a) ?? 0) - (wins.get(b) ?? 0))
  return ordered.slice(0, count)
}

/** 計算各提權分組對應的實際權重倍率對應（僅保留 > 1.0× 真正獲得提權的分組） */
function buildBoostMultiplierMap(
  boostedKeys: readonly string[],
  activeGroups: ReadonlyMap<string, Person[]>,
  fixedMultiplier?: number,
): Map<string, number> {
  const map = new Map<string, number>()
  if (boostedKeys.length === 0 || activeGroups.size === 0) return map
  let totalPeople = 0
  for (const members of activeGroups.values()) totalPeople += members.length
  const avgGroupSize = totalPeople / activeGroups.size
  for (const key of boostedKeys) {
    const size = activeGroups.get(key)?.length ?? 0
    const mult =
      fixedMultiplier !== undefined
        ? fixedMultiplier
        : adaptiveBoostMultiplier(size, avgGroupSize)
    if (mult > 1) map.set(key, mult)
  }
  return map
}

/**
 * 密碼學無偏定點整數加權無放回抽樣（1.00× = 100）。
 * 當 uniqueDept = true 時，同一輪（以及 initialUsedDepts 中的同獎項前期批次）
 * 優先只從未命中過的原始部門抽取；若剩餘可選部門已耗盡則自動放寬備援。
 */
function weightedSample(
  pool: readonly Person[],
  n: number,
  multiplierOf: (person: Person) => number,
  uniqueDept = false,
  initialUsedDepts?: ReadonlySet<string>,
): Person[] {
  const remaining = [...pool]
  const picked: Person[] = []
  const usedDepts = new Set<string>(initialUsedDepts ?? [])
  const count = Math.max(0, Math.min(n, remaining.length))

  for (let k = 0; k < count; k++) {
    let candidateIndices: number[] = []
    if (uniqueDept) {
      for (let i = 0; i < remaining.length; i++) {
        const d = deptNameOf(remaining[i])
        if (!d || !usedDepts.has(d)) candidateIndices.push(i)
      }
    }
    if (candidateIndices.length === 0) {
      candidateIndices = remaining.map((_, i) => i)
    }

    let totalWeight = 0
    const weights: number[] = new Array(candidateIndices.length)
    for (let i = 0; i < candidateIndices.length; i++) {
      const person = remaining[candidateIndices[i]]
      const w = Math.max(1, Math.round(multiplierOf(person) * WEIGHT_PRECISION))
      weights[i] = w
      totalWeight += w
    }
    let r = randomInt(totalWeight)
    let chosenPos = candidateIndices.length - 1
    for (let i = 0; i < candidateIndices.length; i++) {
      r -= weights[i]
      if (r < 0) {
        chosenPos = i
        break
      }
    }
    const chosenIdx = candidateIndices[chosenPos]
    const winner = remaining[chosenIdx]
    picked.push(winner)
    const winDept = deptNameOf(winner)
    if (winDept) usedDepts.add(winDept)
    remaining.splice(chosenIdx, 1)
  }

  return picked
}

/**
 * 分析目前這一輪將會應用的部門抽樣策略（供控制台與手機遙控端展示精準提示）。
 */
export function analyzeDeptDrawStrategy(params: {
  pool: readonly Person[]
  allPeople?: readonly Person[]
  records?: readonly WinRecord[]
  effective: number
  enabled: boolean
  isBoostPrize: boolean
  uniqueDept?: boolean
  boostMultiplier?: number
}): DeptDrawStrategyInfo {
  const {
    pool,
    allPeople,
    records = [],
    effective,
    enabled,
    isBoostPrize,
    uniqueDept = false,
    boostMultiplier,
  } = params
  const part = partitionMergedDeptGroups(pool, allPeople)
  const smallDeptNames = [...part.smallDeptNames]
  const boostGroupLimit = boostGroupCountOf(part.allActiveGroups.size)
  const fallbackMult = boostMultiplier ?? BOOST_WEIGHT_MULTIPLIER

  if (!enabled || part.rawDeptCount === 0 || effective <= 0) {
    return {
      rawDeptCount: part.rawDeptCount,
      groupCount: part.groups.size,
      smallDeptNames,
      smallDeptThreshold: part.smallDeptThreshold,
      mergedSmallCount: part.mergedSmallCount,
      boostGroupLimit,
      mode: 'off',
      uniqueDept: false,
      boostedGroupLabels: [],
      boostedGroups: [],
      boostMultiplier: fallbackMult,
    }
  }

  if (part.groups.size > 0 && effective >= part.groups.size) {
    return {
      rawDeptCount: part.rawDeptCount,
      groupCount: part.groups.size,
      smallDeptNames,
      smallDeptThreshold: part.smallDeptThreshold,
      mergedSmallCount: part.mergedSmallCount,
      boostGroupLimit,
      mode: 'coverage',
      uniqueDept: false,
      boostedGroupLabels: [],
      boostedGroups: [],
      boostMultiplier: fallbackMult,
    }
  }

  if (isBoostPrize && (boostMultiplier === undefined || boostMultiplier > 1)) {
    const boosted = pickLeastWinningGroups(
      part.allActiveGroups,
      records,
      part.smallDeptNames,
      boostGroupLimit,
      true,
    )
    if (boosted.length > 0) {
      const multMap = buildBoostMultiplierMap(boosted, part.allActiveGroups, boostMultiplier)
      const boostedGroups = boosted
        .filter((key) => multMap.has(key))
        .map((key) => ({
          label: groupLabelOf(key),
          multiplier: multMap.get(key)!,
        }))
      if (boostedGroups.length > 0) {
        return {
          rawDeptCount: part.rawDeptCount,
          groupCount: part.groups.size,
          smallDeptNames,
          smallDeptThreshold: part.smallDeptThreshold,
          mergedSmallCount: part.mergedSmallCount,
          boostGroupLimit,
          mode: 'top4-boost',
          uniqueDept,
          boostedGroupLabels: boostedGroups.map((g) => g.label),
          boostedGroups,
          boostMultiplier: fallbackMult,
        }
      }
    }
  }

  return {
    rawDeptCount: part.rawDeptCount,
    groupCount: part.groups.size,
    smallDeptNames,
    smallDeptThreshold: part.smallDeptThreshold,
    mergedSmallCount: part.mergedSmallCount,
    boostGroupLimit,
    mode: 'random',
    uniqueDept,
    boostedGroupLabels: [],
    boostedGroups: [],
    boostMultiplier: fallbackMult,
  }
}

/**
 * 部門保底 + 一至四等獎自適應反比提權抽樣（二至四等獎同獎項不重複部門）。
 *
 * @param pool    候選池
 * @param n       本輪名額
 * @param enabled 是否啟用部門保底與平衡策略；關掉即退回純隨機
 * @param options 可選上下文（完整名單、已中獎記錄、是否為一至四等獎、是否不重複部門）
 * @returns 打亂順序後的中獎者，長度 = min(n, pool.length)
 */
export function sampleWithDeptCoverage(
  pool: readonly Person[],
  n: number,
  enabled = true,
  options: DeptDrawOptions = {},
): Person[] {
  const total = Math.max(0, Math.min(Math.floor(n) || 0, pool.length))
  if (total === 0) return []
  if (!enabled) return sample(pool, total)

  const part = partitionMergedDeptGroups(pool, options.allPeople)
  if (part.rawDeptCount === 0) return sample(pool, total)

  // 場景 A：名額 ≥ 合併後的有效分組數 → 全覆蓋保底（每組先保底 1 人，餘下全體隨機）
  if (part.groups.size > 0 && total >= part.groups.size) {
    const reserved: Person[] = []
    const taken = new Set<Person>()
    for (const members of part.groups.values()) {
      const [one] = sample(members, 1)
      if (!one || taken.has(one)) continue
      reserved.push(one)
      taken.add(one)
    }

    const rest = pool.filter((p) => !taken.has(p))
    const extra = sample(rest, total - reserved.length)
    return sample([...reserved, ...extra], reserved.length + extra.length)
  }

  // 若開啟同獎項不重複部門（二/三/四等獎），同步收集同 prizeId 已抽中的部門（相容分批抽同一獎項）
  const uniqueDept = options.uniqueDept === true
  const initialUsedDepts = new Set<string>()
  if (uniqueDept && options.prizeId && options.records) {
    for (const r of options.records) {
      if (r.prizeId === options.prizeId) {
        const d = deptNameOf(r.person)
        if (d) initialUsedDepts.add(d)
      }
    }
  }

  // 場景 B：名額不足全覆蓋，且屬於「一至四等獎」（不含特等獎） → 最少中獎 k 組平滑反比自適應提權（1.0× ~ 3.0×）
  const fixedMult = options.boostMultiplier
  if (
    options.isBoostPrize &&
    (fixedMult === undefined || fixedMult > 1) &&
    options.records &&
    options.records.length > 0
  ) {
    const boostGroupLimit = boostGroupCountOf(part.allActiveGroups.size)
    const boostedList = pickLeastWinningGroups(
      part.allActiveGroups,
      options.records,
      part.smallDeptNames,
      boostGroupLimit,
      false,
    )
    if (boostedList.length > 0) {
      const multMap = buildBoostMultiplierMap(boostedList, part.allActiveGroups, fixedMult)
      if (multMap.size > 0) {
        const picked = weightedSample(
          pool,
          total,
          (p) => {
            const key = mergedGroupKeyOf(p, part.smallDeptNames)
            return (key && multMap.get(key)) || 1
          },
          uniqueDept,
          initialUsedDepts,
        )
        return sample(picked, picked.length)
      }
    }
  }

  // 場景 C：其餘情況（如無歷史記錄的二/三/四等獎仍保留不重複部門，特等獎純隨機）
  if (uniqueDept) {
    const picked = weightedSample(pool, total, () => 1, true, initialUsedDepts)
    return sample(picked, picked.length)
  }
  return sample(pool, total)
}
