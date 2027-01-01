/**
 * 中獎名單報表：所有抽獎時間與得主。Excel 檔、列印頁（桌面版用它轉成 PDF）與手機下載頁共用同一份內容。
 *
 * 每次下載都從目前的記錄重新整理，所以抽完獎不需要按任何按鈕，下載到的就是最新的名單。
 * 顯示規則和中獎記錄頁、CSV 匯出相同（src/lib/recordView.ts、src/lib/csv.ts；有測試比對兩邊）：
 *   - 姓名、部門與獎項名稱用現在的；獎品是當時實際抽到的，不跟著改
 *   - 作廢的記錄另外列，姓名與部門照當時的內容（那個工號之後可能換成別人）
 *   - 輪次寫成「第 N 輪」「接力第 N 位」，作廢的也一起排，輪次才不會因為作廢而變動
 */

import crypto from 'node:crypto'

export { landingHtml, refusedHtml, reportHtml } from './report-html.js'

const DEFAULT_TITLE = '年會抽獎'
const pad = (n) => String(n).padStart(2, '0')

/** 這台電腦時區的「2027-01-15 19:30:05」；時間壞掉時留白 */
export function timeText(value) {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

const timeOf = (record) => {
  const at = new Date(record?.time).getTime()
  return Number.isFinite(at) ? at : 0
}

const inTimeOrder = (records) =>
  records.map((record, index) => ({ record, index })).sort((a, b) => timeOf(a.record) - timeOf(b.record) || a.index - b.index).map((item) => item.record)

function roundLabels(all) {
  const rounds = new Map()
  const turns = new Map()
  const labels = new Map()
  for (const record of inTimeOrder(all)) {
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

const text = (value) => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [])

/**
 * @param {{ people?: unknown, prizes?: unknown, records?: unknown, voided?: unknown, settings?: any }} data server/store.js 的 readAll()
 * @param {{ includeVoided?: boolean }} [options] includeVoided = false：不列出作廢的記錄（給手機下載的版本）；輪次照樣把作廢的算進去
 */
export function buildReport(data, now = new Date(), { includeVoided = true } = {}) {
  const prizes = list(data?.prizes)
  const records = list(data?.records).filter((r) => r.person && typeof r.person === 'object')
  const voided = list(data?.voided).filter((r) => r.person && typeof r.person === 'object')
  const roster = data?.settings?.roster ?? {}
  const prizeNames = new Map(prizes.map((p) => [p.id, text(p.name)]))
  const people = new Map(list(data?.people).map((p) => [p.id, p]))
  const rounds = roundLabels([...records, ...voided])

  const row = (record, isVoided) => {
    const current = isVoided ? undefined : people.get(record.person.id)
    return {
      time: text(record.time),
      timeText: timeText(record.time),
      prizeId: text(record.prizeId),
      prize: prizeNames.get(record.prizeId) ?? text(record.prizeName),
      gift: text(record.gift),
      name: text(current?.name ?? record.person.name),
      dept: text(current?.dept ?? record.person.dept),
      id: text(record.person.id),
      round: rounds.get(record.id) ?? '',
      session: text(record.relayTitle) || '一般抽獎',
    }
  }
  const winners = inTimeOrder(records).map((record, index) => ({ no: index + 1, ...row(record, false) }))
  const voidedRows = inTimeOrder(includeVoided ? voided : []).map((record, index) => ({ no: index + 1, ...row(record, true), voidedText: timeText(record.voidedAt) }))

  // 照獎項清單的順序；獎項已經刪掉的記錄照第一次出現的順序排在後面
  const order = [...prizes.map((p) => p.id), ...winners.map((w) => w.prizeId)]
  const byPrize = [...new Set(order)]
    .map((prizeId) => ({ rows: winners.filter((w) => w.prizeId === prizeId) }))
    .filter((group) => group.rows.length)
    .map((group) => ({ prize: group.rows[0].prize, rows: group.rows }))

  return {
    title: text(data?.settings?.copy?.title).trim() || DEFAULT_TITLE,
    generatedAt: now.toISOString(),
    generatedText: timeText(now),
    columns: { dept: roster.hasDept !== false, id: roster.hasId !== false },
    winners,
    voided: voidedRows,
    byPrize,
  }
}

/** 報表內容的指紋；不含產生時間，內容沒變就不必重新產生檔案。「依獎項」的排列（跟著獎項清單的順序）也算內容 */
export function reportHash(report) {
  const { title, columns, winners, voided } = report
  const byPrize = report.byPrize.map((group) => [group.prize, group.rows.map((w) => w.no)])
  return crypto.createHash('sha256').update(JSON.stringify({ title, columns, winners, voided, byPrize })).digest('hex')
}

export function reportFilename(report, ext) {
  const stamp = report.generatedText.replace(/[-:]/g, '').replace(' ', '_').slice(0, 13)
  return `中獎名單_${stamp}.${ext}`
}

/* ------------------------------------------------------------------ */
/* Excel                                                                */
/* ------------------------------------------------------------------ */

const head = (labels) => labels.map((value) => ({ value, header: true }))
/** 一律寫成文字：工號保留開頭的 0，開頭是 = 的內容也不會變成公式 */
const cell = (value) => (value === '' ? null : { value, text: true })

/** 依名單設定決定有沒有部門、工號兩欄；widths 與欄位一一對應 */
function identity(columns) {
  const labels = [...(columns.dept ? ['部門'] : []), ...(columns.id ? ['工號'] : [])]
  const widths = [...(columns.dept ? [16] : []), ...(columns.id ? [14] : [])]
  const values = (w) => [...(columns.dept ? [cell(w.dept)] : []), ...(columns.id ? [cell(w.id)] : [])]
  return { labels, widths, values }
}

/** 給 writeWorkbook 的工作表 */
export function reportSheets(report) {
  const who = identity(report.columns)
  const banner = (label, summary) => [
    [{ value: `${report.title} ${label}`, bold: true }],
    [`${summary} · 產生時間 ${report.generatedText}`],
    [],
  ]
  const winners = {
    name: '中獎名單',
    rows: [
      ...banner('中獎名單', `共 ${report.winners.length} 位得主`),
      head(['序號', '中獎時間', '獎項', '獎品', '姓名', ...who.labels, '輪次', '場次']),
      ...report.winners.map((w) => [w.no, cell(w.timeText), cell(w.prize), cell(w.gift), cell(w.name), ...who.values(w), cell(w.round), cell(w.session)]),
    ],
    widths: [8, 22, 18, 24, 16, ...who.widths, 14, 18],
    frozenRows: 4,
  }
  const byPrize = {
    name: '依獎項',
    rows: [
      ...banner('中獎名單（依獎項）', `共 ${report.byPrize.length} 個獎項`),
      head(['獎項', '獎品', '姓名', ...who.labels, '中獎時間']),
      ...report.byPrize.flatMap((group) => group.rows.map((w) => [cell(w.prize), cell(w.gift), cell(w.name), ...who.values(w), cell(w.timeText)])),
    ],
    widths: [18, 24, 16, ...who.widths, 22],
    frozenRows: 4,
  }
  const voided = {
    name: '已作廢',
    rows: [
      ...banner('已作廢的記錄', `共 ${report.voided.length} 筆，不列入得主`),
      head(['序號', '中獎時間', '獎項', '獎品', '姓名', ...who.labels, '輪次', '場次', '作廢時間']),
      ...report.voided.map((w) => [w.no, cell(w.timeText), cell(w.prize), cell(w.gift), cell(w.name), ...who.values(w), cell(w.round), cell(w.session), cell(w.voidedText)]),
    ],
    widths: [8, 22, 18, 24, 16, ...who.widths, 14, 18, 22],
    frozenRows: 4,
  }
  return report.voided.length ? [winners, byPrize, voided] : [winners, byPrize]
}
