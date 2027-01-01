import type { Person, RosterSettings, WinRecord } from '../store/types'
import { nameKey, normalizeZone, parseZones, zonesOf } from './zones.ts'
import { shortId } from './random.ts'

const isComma = (c: string) => c === ',' || c === '，' || c === '\t'
const isSpace = (c: string) => /\s/.test(c)

/**
 * 逐行解析：支援半形逗號 / 全形逗號 / Tab 分隔，支援雙引號包裹欄位。
 * 與原版行為保持一致，額外容忍全形逗號。
 */
export function parseLine(line: string, separates: (c: string) => boolean = isComma): string[] {
  const fields: string[] = []
  let part = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        part += '"'
        i++
      } else {
        quoted = !quoted
      }
    } else if (!quoted && separates(c)) {
      fields.push(part.trim())
      part = ''
    } else {
      part += c
    }
  }
  fields.push(part.trim())
  return fields
}

export type ImportResult = {
  /** 要新增的人 */
  people: Person[]
  added: number
  /** 已在名單中或檔案內重複、合併成同一人的筆數 */
  merged: number
  /** 現有人員更新後的分區（工號 → 所有分區），只包含有變更的人 */
  zones: Map<string, string[]>
  /** 工號相同但姓名不同，無法判斷是誰，未匯入 */
  conflicts: string[]
  /** 沒有工號，而名單中有多位同名同部門的人，未匯入 */
  ambiguous: string[]
}

export type ImportOptions = {
  /** 這份名單所屬的分區；空字串代表不分區 */
  zone?: string
  /** true = 以這份名單取代現有人員原本的分區；false = 保留原有分區再加上新的 */
  replaceZones?: boolean
  /** 這份名單有哪些欄位；沒勾選的欄位不讀（表頭裡有也一樣）。預設工號與部門都有 */
  fields?: RosterFields
  /** 已經有的分區（分區清單、獎項限定的分區）。檔案裡的分區只差大小寫或全半形時，併到這裡的寫法 */
  knownZones?: readonly string[]
}

export type RosterFields = { id: boolean; dept: boolean }

const fieldsOf = (roster?: Partial<Pick<RosterSettings, 'hasId' | 'hasDept'>>): RosterFields => ({
  id: roster?.hasId !== false,
  dept: roster?.hasDept !== false,
})

/* ------------------------------------------------------------------ */
/* 表頭識別                                                             */
/* ------------------------------------------------------------------ */

type Column = 'name' | 'dept' | 'id' | 'zone'

/**
 * 表頭別名。Excel 匯出的名單表頭五花八門，這裡只收高頻寫法。
 * 被識別到以後整行跳過，同時用它決定後面各列的順序。
 */
const HEADER_ALIASES: Record<string, Column> = {
  姓名: 'name', 名字: 'name', 員工姓名: 'name', 人員姓名: 'name', 員工: 'name', 名稱: 'name',
  中文姓名: 'name', 同仁姓名: 'name', 同仁: 'name',
  name: 'name', username: 'name',
  部門: 'dept', 所屬部門: 'dept', 科室: 'dept', 單位: 'dept', 部門名稱: 'dept',
  部門別: 'dept', 單位名稱: 'dept', 處室: 'dept',
  dept: 'dept', department: 'dept',
  工號: 'id', 員工工號: 'id', 員工編號: 'id', 員編: 'id', 編號: 'id', 序號: 'id', 帳號: 'id', 職工編號: 'id',
  id: 'id', no: 'id', code: 'id',
  分區: 'zone', 名單分區: 'zone', 人員分區: 'zone', 抽獎分區: 'zone', 分組: 'zone', 抽獎分組: 'zone', zone: 'zone',
  // 相容簡體中文表頭
  分区: 'zone', 分组: 'zone',
  员工姓名: 'name', 人员姓名: 'name', 员工: 'name', 名称: 'name',
  部门: 'dept', 所属部门: 'dept', 单位: 'dept', 部门名称: 'dept',
  工号: 'id', 员工工号: 'id', 员工编号: 'id', 编号: 'id', 序号: 'id', 账号: 'id',
}

/** 流水號性質的表頭；有別的工號欄時不採用 */
const ORDINAL_HEADERS = new Set(['序號', '編號', 'no', '序号', '编号'])

/** 表頭單元格正規化：去空白、去下劃線、統一小寫 */
const normalizeHeader = (cell: string) => cell.trim().toLowerCase().replace(/[\s_\-/]+/g, '')

type ColumnMap = Record<Column, number>

/**
 * 嘗試把一行當表頭解析。
 * 要求至少命中 2 個已知列名、且必須包含姓名列——否則可能只是某個員工
 * 恰好叫「說明」「部門」之類的詞，誤判成表頭會直接吞掉一個真人。
 * 快速匯入的工作表規定第一列就是表頭，只有「姓名」一欄也算（minHits = 1）。
 *
 * 「序號」「編號」這類欄位多半只是流水號：同時有「工號」「員工編號」時用後者；
 * strictId 時完全不把流水號當成工號（多個工作表各自從 1 編號，會被當成工號重複）。
 */
export function detectHeader(fields: readonly string[], { minHits = 2, strictId = false } = {}): ColumnMap | null {
  const found: Partial<Record<Column, number>> = {}
  let ordinal = -1
  for (let i = 0; i < fields.length; i++) {
    const key = normalizeHeader(fields[i] ?? '')
    if (!Object.hasOwn(HEADER_ALIASES, key)) continue
    const col = HEADER_ALIASES[key]
    if (col === 'id' && ORDINAL_HEADERS.has(key)) {
      if (ordinal < 0) ordinal = i
    } else if (found[col] === undefined) {
      found[col] = i
    }
  }
  if (found.id === undefined && ordinal >= 0 && !strictId) found.id = ordinal
  const hits = Object.keys(found).length
  if (hits < minHits || found.name === undefined) return null
  return { name: found.name, dept: found.dept ?? -1, id: found.id ?? -1, zone: found.zone ?? -1 }
}

/* ------------------------------------------------------------------ */
/* 用空格間隔的名單                                                       */
/* ------------------------------------------------------------------ */

const isHan = (text: string) => /^\p{Script=Han}+$/u.test(text)
const isOneHan = (text: string) => /^\p{Script=Han}$/u.test(text)
const isLatin = (text: string) => /^[\p{Script=Latin}][\p{Script=Latin}.'’-]*$/u.test(text)
/** IT、HR 這類縮寫多半是部門，不是英文姓名的一部分 */
const isAcronym = (text: string) => /^[A-Z]{2,4}$/.test(text)
/** 看起來是工號：數字，前面可以有幾個英文字母（001、E001、TW-12） */
const isIdLike = (text: string) => /^[A-Za-z]{0,5}[-_]?\d+$/.test(text.normalize('NFKC'))

/**
 * 姓名本身也可能有空格，從 at 開始算姓名佔了幾段：
 * 「王 小明」「王　明」為了對齊而拉開的中文姓名，以及 John Smith 這種英文姓名。
 */
function nameLength(tokens: readonly string[], at: number, latin: boolean): number {
  const [first, second] = [tokens[at], tokens[at + 1]]
  if (second === undefined) return 1
  if (isHan(first)) {
    let n = 1
    if (isOneHan(first) && isHan(second) && second.length <= 2) n = 2
    // 名字的每個字都拉開：部門不會只有一個字，所以落單的字都算姓名
    while (at + n < tokens.length && isOneHan(tokens[at + n]) && n < 4) n++
    return n
  }
  if (!latin || !isLatin(first)) return 1
  let n = 1
  while (at + n < tokens.length && isLatin(tokens[at + n]) && (isAcronym(first) || !isAcronym(tokens[at + n]))) n++
  return n
}

const joinName = (tokens: readonly string[]) => tokens.join(tokens.every(isHan) ? '' : ' ')

/**
 * 沒有逗號也沒有 Tab 的一行：用空格（半形、全形、連續多個都可以）拆成欄位，順序與逗號分隔時相同。
 * 名單只有姓名一欄時，同一行可以寫很多人，所以回傳可能不只一筆。
 */
function splitBySpace(line: string, use: RosterFields, headerWidth: number): string[][] {
  const tokens = parseLine(line, isSpace).filter(Boolean)
  if (headerWidth) {
    // 有表頭：段數剛好就照欄位放，不然就是姓名裡有空格
    if (tokens.length === headerWidth) return [tokens]
    const n = nameLength(tokens, 0, true)
    return [[joinName(tokens.slice(0, n)), ...tokens.slice(n)]]
  }
  if (!use.dept && !use.id) {
    if (tokens.length <= 4 && tokens.every(isOneHan)) return [[joinName(tokens)]]
    const rows: string[][] = []
    for (let i = 0; i < tokens.length; ) {
      const pair = isOneHan(tokens[i]) ? Math.min(2, nameLength(tokens, i, true)) : isHan(tokens[i]) ? 1 : nameLength(tokens, i, true)
      rows.push([joinName(tokens.slice(i, i + pair))])
      i += pair
    }
    return rows
  }
  const width = 1 + Number(use.dept) + Number(use.id)
  const exact = tokens.length === width && use.id && isIdLike(tokens[width - 1])
  const n = nameLength(tokens, 0, !exact)
  const name = joinName(tokens.slice(0, n))
  const rest = tokens.slice(n)
  // 「王小明 001」省略了部門：認得出工號就放工號，前面的都是部門
  const at = use.id ? rest.findIndex(isIdLike) : -1
  if (at >= 0) return [[name, ...(use.dept ? [rest.slice(0, at).join(' ')] : []), rest[at]]]
  return [[name, ...rest]]
}

export type RosterRow = { name: string; dept: string; id: string; zones: string[] }

/** 沒有表頭時的固定順序「姓名,部門,工號」；名單設定沒勾選的欄位從順序裡拿掉 */
const plainColumns = (use: RosterFields): ColumnMap => ({ name: 0, dept: use.dept ? 1 : -1, id: use.id ? (use.dept ? 2 : 1) : -1, zone: -1 })

/** 一列欄位 → 一個人；沒有姓名、或其實是表頭（只有「姓名」一欄時認不出表頭）就略過 */
function toRosterRow(fields: readonly string[], cols: ColumnMap, use: RosterFields, header: ColumnMap | null): RosterRow | null {
  const name = (fields[cols.name] ?? '').trim().slice(0, 30)
  if (!name) return null
  if (HEADER_ALIASES[normalizeHeader(name)] === 'name') return null
  return {
    name,
    dept: use.dept ? (fields[cols.dept] ?? '').trim().slice(0, 40) : '',
    id: use.id ? (fields[cols.id] ?? '').trim().slice(0, 60) : '',
    zones: header && header.zone >= 0 ? parseZones(fields[header.zone] ?? '') : [],
  }
}

/** 把名單文字讀成一筆一筆的人，還沒有和現有名單比對。匯入與匯入前的預覽共用，看到的就是會匯入的 */
export function readRows(raw: string, use: RosterFields = { id: true, dept: true }): { rows: RosterRow[]; hasZone: boolean } {
  const plain = plainColumns(use)
  const rows: RosterRow[] = []
  let header: ColumnMap | null = null
  let headerWidth = 0
  let headerChecked = false

  for (const line of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const byComma = parseLine(line)

    // 只在第一個非空行判斷表頭，避免把中間某行資料誤當表頭
    if (!headerChecked) {
      headerChecked = true
      const cells = byComma.length > 1 ? byComma : parseLine(line, isSpace).filter(Boolean)
      header = detectHeader(cells)
      if (header) {
        headerWidth = cells.length
        continue
      }
    }

    const cols = header ?? plain
    // 有表頭而姓名不在第一欄時，姓名裡的空格無從判斷，照欄位順序放
    const spaced = header && header.name > 0 ? [parseLine(line, isSpace).filter(Boolean)] : splitBySpace(line, use, headerWidth)
    for (const fields of byComma.length > 1 ? [byComma] : spaced) {
      const row = toRosterRow(fields, cols, use, header)
      if (row) rows.push(row)
    }
  }
  return { rows, hasZone: Boolean(header && header.zone >= 0) }
}

/**
 * 解析名單文字，並與現有名單合併去重複。
 * 欄位用逗號、Tab 或空格間隔（見 readRows）。
 *
 * 列的取法分兩種：
 * - 首行被識別為表頭 → 按表頭給出的列序取值，順序任意（Excel 裡工號在前很常見）
 * - 沒識別到表頭 → 退回固定順序「姓名,部門,工號」，部門與工號可省略；
 *   名單設定沒勾選的欄位會從這個順序拿掉（例如沒有部門就是「姓名,工號」）
 *   （分區只從表頭辨識，不猜第四欄是什麼）
 *
 * 同一個人的判斷：
 * - 有工號：工號相同且姓名相同。容許 Excel 去掉開頭的 0、全形半形與大小寫差異
 * - 沒工號：姓名與部門都相同
 * 同一人出現在多個分區的名單時只保留一筆，分區合併；否則他在「不分區」抽獎時機會會加倍。
 */
export function parsePeople(raw: string, existing: readonly Person[], options: ImportOptions = {}): ImportResult {
  const { rows, hasZone } = readRows(raw, options.fields ?? { id: true, dept: true })
  return mergeRows(rows, hasZone, existing, options)
}

/**
 * 同 parsePeople，但內容已經是一列一列的欄位（Excel 工作表），不用再猜分隔符號；整列空白的略過。
 * 表頭同樣只在第一個非空白列判斷。
 */
export function parsePeopleRows(
  lines: readonly (readonly string[])[],
  existing: readonly Person[],
  options: ImportOptions = {},
): ImportResult {
  const use = options.fields ?? { id: true, dept: true }
  const plain = plainColumns(use)
  const rows: RosterRow[] = []
  let header: ColumnMap | null = null
  let headerChecked = false
  for (const fields of lines) {
    if (!fields.some((cell) => cell?.trim())) continue
    if (!headerChecked) {
      headerChecked = true
      header = detectHeader(fields)
      if (header) continue
    }
    const row = toRosterRow(fields, header ?? plain, use, header)
    if (row) rows.push(row)
  }
  return mergeRows(rows, Boolean(header && header.zone >= 0), existing, options)
}

/** 讀好的名單和現有名單比對、合併（規則見 parsePeople 的說明） */
function mergeRows(rows: readonly RosterRow[], hasZone: boolean, existing: readonly Person[], options: ImportOptions): ImportResult {
  type Entry = { person: Person; zones: Set<string>; isNew: boolean; replaced: boolean }
  const byId = new Map<string, Entry>()
  const byLooseId = new Map<string, Entry>()
  const byName = new Map<string, Entry[]>()
  const looseId = (id: string, name: string) => `${nameKey(id).replace(/^0+(?=\d+$)/, '')}|${nameKey(name)}`
  const use = options.fields ?? { id: true, dept: true }
  // 名單沒有部門欄時只看姓名：名單中的人即使原本帶著部門，也無從分辨
  const nameDept = (name: string, dept: string) => `${nameKey(name)}|${use.dept ? nameKey(dept) : ''}`
  const register = (entry: Entry) => {
    const { id, name, dept } = entry.person
    byId.set(id, entry)
    byLooseId.set(looseId(id, name), entry)
    const key = nameDept(name, dept)
    const same = byName.get(key)
    // 直接加進同一個陣列：每加一個人就複製一次的話，幾千個同名的人會慢到卡住
    if (same) same.push(entry)
    else byName.set(key, [entry])
  }
  for (const person of existing) register({ person, zones: new Set(zonesOf(person)), isNew: false, replaced: false })

  // 「VIP」「vip」「ＶＩＰ」是同一個分區：用已經有的寫法，沒有就用檔案裡第一次出現的寫法
  const spelling = new Map<string, string>()
  const sameZone = (zone: string) => {
    const key = nameKey(zone)
    if (!spelling.has(key)) spelling.set(key, zone)
    return spelling.get(key)!
  }
  for (const zone of options.knownZones ?? []) if (zone) sameZone(zone)
  for (const person of existing) zonesOf(person).forEach(sameZone)

  const targetZone = normalizeZone(options.zone)
  const conflicts: string[] = []
  const ambiguous: string[] = []
  const created: Entry[] = []
  let merged = 0

  for (const { name, dept, id, zones: ownZones } of rows) {
    const rowZones = [...new Set(ownZones.map(sameZone))]
    if (targetZone && !rowZones.includes(targetZone)) rowZones.push(targetZone)

    let entry: Entry | undefined
    if (id) {
      entry = byId.get(id)
      if (entry && nameKey(entry.person.name) !== nameKey(name)) {
        conflicts.push(`${id} ${entry.person.name}／${name}`)
        continue
      }
      entry ??= byLooseId.get(looseId(id, name))
    } else {
      const same = byName.get(nameDept(name, dept)) ?? []
      if (same.length > 1) {
        ambiguous.push(dept ? `${name}（${dept}）` : name)
        continue
      }
      entry = same[0]
    }

    if (entry) {
      merged++
      // 取代模式：第一次遇到現有人員時先清掉原本的分區，同檔案內後續的列再累加
      const hasZoneInfo = Boolean(targetZone) || hasZone
      if (options.replaceZones && hasZoneInfo && !entry.isNew && !entry.replaced) entry.zones.clear()
      entry.replaced = true
      for (const zone of rowZones) entry.zones.add(zone)
      continue
    }
    entry = { person: { id: id || shortId(), name, dept }, zones: new Set(rowZones), isNew: true, replaced: true }
    register(entry)
    created.push(entry)
  }

  const zones = new Map<string, string[]>()
  for (const { person, zones: next, isNew } of byId.values()) {
    const old = zonesOf(person)
    if (!isNew && (next.size !== old.length || old.some((z) => !next.has(z)))) zones.set(person.id, [...next])
  }
  const people = created.map(({ person, zones: own }) => (own.size ? { ...person, zones: [...own] } : person))
  return { people, added: people.length, merged, zones, conflicts, ambiguous }
}

/** 生成示範名單：300 人，20 個姓氏 × 15 個名字，輪轉分配 5 個部門 */
export function demoPeople(count = 300): Person[] {
  const surnames = [...'陳林王李張劉黃吳周徐孫胡朱高何郭馬羅梁宋']
  const given = [
    '子涵', '嘉怡', '宇軒', '雨桐', '浩然', '思遠', '欣悅', '一諾', '明哲', '梓萱',
    '晨曦', '俊傑', '詩涵', '志遠', '佳寧',
  ]
  const depts = ['市場部', '研發部', '行政部', '營運部', '銷售部']
  return Array.from({ length: count }, (_, i) => ({
    id: String(i + 1).padStart(4, '0'),
    name: surnames[i % 20] + given[Math.floor(i / 20) % given.length],
    dept: depts[i % depts.length],
  }))
}

/** 開頭是公式符號（含全形、Tab 與換行）的內容前面加單引號，試算表才不會當成公式執行 */
const csvCell = (value: unknown) =>
  '"' + String(value ?? '').replace(/^[=+@\-\t\r\n＝＋－＠]/, "'$&").replace(/"/g, '""') + '"'

const toCsv = (rows: readonly (readonly unknown[])[]) => '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n')

/** 參與名單；沒勾選的欄位不輸出 */
export function peopleToCsv(people: readonly Person[], roster?: Partial<Pick<RosterSettings, 'hasId' | 'hasDept'>>): string {
  const use = fieldsOf(roster)
  const pick = (dept: string, id: string) => [...(use.dept ? [dept] : []), ...(use.id ? [id] : [])]
  return toCsv([
    ['姓名', ...pick('部門', '工號'), '分區'],
    ...people.map((p) => [p.name, ...pick(p.dept, p.id), zonesOf(p).join('、')]),
  ])
}

/**
 * 每一筆記錄在匯出檔裡的輪次。記錄裡存的是內部編號，匯出要寫成看得懂的：
 * 一般抽獎是「第 N 輪」，接力抽獎是那一場的「接力第 N 位」。作廢的記錄照當時的先後一起排，輪次才不會因為作廢而變動。
 */
function roundLabels(all: readonly WinRecord[]): Map<string, string> {
  const timeOf = (r: WinRecord) => {
    const at = new Date(r.time).getTime()
    return Number.isFinite(at) ? at : 0
  }
  const inOrder = all.map((record, index) => ({ record, index })).sort((a, b) => timeOf(a.record) - timeOf(b.record) || a.index - b.index)
  const rounds = new Map<string, number>()
  const turns = new Map<string, number>()
  const labels = new Map<string, string>()
  for (const { record } of inOrder) {
    if (record.relayId) {
      const turn = (turns.get(record.relayId) ?? 0) + 1
      turns.set(record.relayId, turn)
      labels.set(record.id, `接力第 ${turn} 位`)
    } else {
      if (!rounds.has(record.round)) rounds.set(record.round, rounds.size + 1)
      labels.set(record.id, `第 ${rounds.get(record.round)} 輪`)
    }
  }
  return labels
}

/** 中獎名單。有作廢的記錄時多一欄備註，並把作廢的列在最後：發獎照前面有效的得主即可 */
export function recordsToCsv(
  records: readonly WinRecord[],
  roster?: Partial<Pick<RosterSettings, 'hasId' | 'hasDept'>>,
  voided: readonly WinRecord[] = [],
): string {
  const use = fieldsOf(roster)
  const pick = (dept: string, id: string) => [...(use.dept ? [dept] : []), ...(use.id ? [id] : [])]
  const note = (text: string) => (voided.length ? [text] : [])
  const rounds = roundLabels([...records, ...voided])
  const row = (r: WinRecord, mark: string) => [
    r.person.name,
    ...pick(r.person.dept, r.person.id),
    r.prizeName,
    r.gift,
    rounds.get(r.id) ?? '',
    new Date(r.time).toLocaleString('zh-TW'),
    r.relayTitle ?? '一般抽獎',
    ...note(mark),
  ]
  return toCsv([
    ['姓名', ...pick('部門', '工號'), '獎項', '獎品', '輪次', '中獎時間', '場次', ...note('備註')],
    ...records.map((r) => row(r, '')),
    ...voided.map((r) => row(r, '已作廢')),
  ])
}

/** 把 CSV 內容存成檔案（由瀏覽器下載） */
export function saveCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
