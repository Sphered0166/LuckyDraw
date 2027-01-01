/**
 * 得主名單分頁：一輪抽出的人一頁放不下時（例如一次抽一千位），照設定好的欄位排序後分頁。
 *
 * 照部門或分區排時，同一個部門盡量完整放在同一頁，頁面標出「這一頁是哪些部門」，
 * 主持人就能一頁一頁請該部門看螢幕。一頁放得下的名單不重排，維持抽出的順序。
 *
 * 這裡只決定「誰在第幾頁」；一頁最多放幾個人由大螢幕照實際的畫面大小算出來（見 stageLayout.ts）。
 */

import type { RosterSettings, Winner, WinnerSort } from '../store/types'

export const WINNER_SORT_LABELS: Record<WinnerSort, string> = {
  dept: '部門',
  id: '工號',
  name: '姓名',
  zone: '分區',
  draw: '抽出順序（不重排）',
}

export const WINNER_SORTS = Object.keys(WINNER_SORT_LABELS) as WinnerSort[]

const isWinnerSort = (value: unknown): value is WinnerSort => typeof value === 'string' && Object.hasOwn(WINNER_SORT_LABELS, value)

type RosterFields = Pick<RosterSettings, 'hasId' | 'hasDept' | 'zones'>

/** 實際採用的排序：沒設定過照部門；名單沒有那個欄位時改用下一個有的（分區 → 部門 → 工號 → 姓名） */
export function effectiveWinnerSort(sort: unknown, roster: RosterFields): WinnerSort {
  let wanted: WinnerSort = isWinnerSort(sort) ? sort : 'dept'
  if (wanted === 'zone' && !roster.zones.length) wanted = 'dept'
  if (wanted === 'dept' && !roster.hasDept) wanted = 'id'
  if (wanted === 'id' && !roster.hasId) wanted = 'name'
  return wanted
}

export type WinnerPage<T extends Winner = Winner> = {
  people: T[]
  /** 這一頁是誰：部門或分區的名稱、工號或姓名的範圍；不重排時是空字串 */
  label: string
}

export type PageOptions = {
  sort: WinnerSort
  /** 一頁最多放幾個人 */
  capacity: number
  roster: RosterFields
  /** 這個人現在屬於哪些分區；沒給就用得主資料上記的（抽出當時的分區） */
  zonesOf?: (person: Winner) => readonly string[] | undefined
}

const NO_DEPT = '未填部門'
const NO_ZONE_LABEL = '未分區'
/** 一頁的標題最多列幾個部門，其餘寫「等 N 個」 */
const LABEL_NAMES = 3

/** 「A2」排在「A10」前面；中文照系統的繁體中文排序（筆畫） */
const collator = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' })

type Group<T> = { name: string; people: T[] }

const byPerson = (byId: boolean) => (a: Winner, b: Winner) =>
  (byId ? collator.compare(a.id, b.id) : 0) || collator.compare(a.name, b.name) || collator.compare(a.id, b.id)

function groupBy<T extends Winner>(winners: readonly T[], keyOf: (person: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const person of winners) {
    const key = keyOf(person)
    const list = groups.get(key)
    if (list) list.push(person)
    else groups.set(key, [person])
  }
  return groups
}

function deptGroups<T extends Winner>(winners: readonly T[], roster: RosterFields): Group<T>[] {
  const groups = groupBy(winners, (p) => p.dept?.trim() || NO_DEPT)
  const order = (name: string) => (name === NO_DEPT ? 1 : 0)
  return [...groups.keys()]
    .sort((a, b) => order(a) - order(b) || collator.compare(a, b))
    .map((name) => ({ name, people: groups.get(name)!.sort(byPerson(roster.hasId)) }))
}

function zoneGroups<T extends Winner>(winners: readonly T[], { roster, zonesOf }: PageOptions): Group<T>[] {
  const rank = new Map(roster.zones.map((zone, index) => [zone, index]))
  // 屬於好幾個分區的人只出現一次：算在設定順序最前面的那一個分區
  const mainZone = (person: T) => {
    const own = (zonesOf?.(person) ?? person.zones ?? []).filter(Boolean)
    if (!own.length) return NO_ZONE_LABEL
    return [...own].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || collator.compare(a, b))[0]
  }
  const groups = groupBy(winners, mainZone)
  const order = (name: string) => (name === NO_ZONE_LABEL ? Infinity : (rank.get(name) ?? roster.zones.length))
  const inZone = (a: Winner, b: Winner) => (roster.hasDept ? collator.compare(a.dept ?? '', b.dept ?? '') : 0) || byPerson(roster.hasId)(a, b)
  return [...groups.keys()]
    .sort((a, b) => order(a) - order(b) || collator.compare(a, b))
    .map((name) => ({ name, people: groups.get(name)!.sort(inZone) }))
}

/** 不分組的名單：平均分成幾頁（70 人、一頁 60 人 → 35 + 35，不是 60 + 10） */
function evenPages<T extends Winner>(people: readonly T[], capacity: number, labelOf: (page: T[]) => string): WinnerPage<T>[] {
  const count = Math.ceil(people.length / capacity)
  const size = Math.ceil(people.length / count)
  return Array.from({ length: count }, (_, i) => people.slice(i * size, (i + 1) * size))
    .filter((page) => page.length)
    .map((page) => ({ people: page, label: labelOf(page) }))
}

type Draft<T> = { people: T[]; names: string[] }

function pageLabel(names: readonly string[], unit: string): string {
  if (names.length <= LABEL_NAMES) return names.join('、')
  return `${names.slice(0, LABEL_NAMES).join('、')} 等 ${names.length} 個${unit}`
}

/**
 * 分組的名單：一組一組照順序放。這一頁剩下的位置放得下整組就接著放，放不下就換頁；
 * 一組比一頁還多時平均拆成幾頁，最後一頁的空位可以接下一組。
 */
function groupedPages<T extends Winner>(groups: readonly Group<T>[], capacity: number, unit: string): WinnerPage<T>[] {
  const pages: Draft<T>[] = []
  let current: Draft<T> = { people: [], names: [] }
  const flush = () => {
    if (current.people.length) pages.push(current)
    current = { people: [], names: [] }
  }
  const add = (people: readonly T[], name: string) => {
    current.people.push(...people)
    current.names.push(name)
  }
  for (const group of groups) {
    const size = group.people.length
    if (size <= capacity - current.people.length) {
      add(group.people, group.name)
      continue
    }
    flush()
    if (size <= capacity) {
      add(group.people, group.name)
      continue
    }
    const parts = Math.ceil(size / capacity)
    const per = Math.ceil(size / parts)
    for (let i = 0; i < parts; i++) {
      add(group.people.slice(i * per, (i + 1) * per), `${group.name}（${i + 1}/${parts}）`)
      if (i < parts - 1) flush()
    }
  }
  flush()
  return pages.map((page) => ({ people: page.people, label: pageLabel(page.names, unit) }))
}

/** 把得主分成一頁一頁；一頁放得下時原樣回傳一頁（不重排） */
export function paginateWinners<T extends Winner>(winners: readonly T[], options: PageOptions): WinnerPage<T>[] {
  const capacity = Math.max(1, Math.floor(options.capacity) || 1)
  if (winners.length <= capacity) return [{ people: [...winners], label: '' }]
  const { sort, roster } = options
  if (sort === 'dept') return groupedPages(deptGroups(winners, roster), capacity, '部門')
  if (sort === 'zone') return groupedPages(zoneGroups(winners, options), capacity, '分區')
  if (sort === 'draw') return evenPages(winners, capacity, () => '')
  const sorted = [...winners].sort(byPerson(sort === 'id'))
  const range = (page: T[]) => {
    const [first, last] = [page[0], page[page.length - 1]]
    return sort === 'id' ? `工號 ${first.id} ～ ${last.id}` : `${first.name} ～ ${last.name}`
  }
  return evenPages(sorted, capacity, range)
}

/** 某個人在第幾頁（從 0 起算）；不在名單裡回傳 -1 */
export function pageOfWinner(pages: readonly WinnerPage[], personId: string): number {
  return pages.findIndex((page) => page.people.some((person) => person.id === personId))
}
