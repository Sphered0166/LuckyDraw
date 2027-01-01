/**
 * 中獎名單的兩個頁面：列印頁（桌面版把它轉成 PDF；手機也可以直接看）與手機掃碼後的下載頁。
 * 都是伺服器直接產生的純 HTML，沒有任何 script；姓名、獎項這些使用者輸入的文字一律跳脫。
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c])

const FONT = `"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Heiti TC", sans-serif`

const page = (title, style, body) => `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>${style}</style>
</head>
<body>
${body}
</body>
</html>
`

const PRINT_STYLE = `
@page { size: A4; margin: 14mm 12mm 16mm; }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px; font-family: ${FONT}; color: #1b1530; font-size: 12px; line-height: 1.5; background: #fff; }
h1 { margin: 0 0 4px; font-size: 22px; }
h2 { margin: 26px 0 8px; font-size: 15px; break-after: avoid; page-break-after: avoid; }
.meta { margin: 0 0 16px; color: #5b5470; }
/* 欄寬固定照比例分配（見 COLUMN_WEIGHTS）：一筆很長的姓名或工號只會在自己的欄位裡折行，不會把別的欄位擠窄 */
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { padding: 6px; border: 1px solid #cfc9de; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #ede7f6; font-weight: 700; white-space: nowrap; }
td.no, td.time { white-space: nowrap; }
.voided th, .voided td { font-size: 11px; padding: 5px; }
.voided td.time { white-space: normal; }
tbody tr:nth-child(even) td { background: #faf8fd; }
.voided td { color: #6b647c; }
.empty { padding: 28px; border: 1px dashed #cfc9de; text-align: center; color: #5b5470; }
/* 手機上直接看：螢幕太窄時表格可以左右捲動，不把九個欄位硬塞進螢幕寬度 */
.scroll { overflow-x: auto; }
@media screen { table { min-width: 680px; } }
@media print { body { padding: 0; } }
`

function identityCells(columns, w) {
  return `${columns.dept ? `<td class="dept">${esc(w.dept)}</td>` : ''}${columns.id ? `<td class="id">${esc(w.id)}</td>` : ''}`
}

function identityHeads(columns) {
  return `${columns.dept ? '<th>部門</th>' : ''}${columns.id ? '<th>工號</th>' : ''}`
}

/** 各欄的寬度比例（A4 直式、12px 字大約可以放下常見長度的內容）；名單沒有的欄位拿掉後照比例重新分配 */
const COLUMN_WEIGHTS = { no: 5, time: 19, prize: 11, gift: 14, name: 12, dept: 10, id: 9, round: 11, session: 9 }
/** 作廢記錄多一欄作廢時間：兩個時間欄改成日期、時間各一行，省下的寬度讓給輪次與場次 */
const VOIDED_WEIGHTS = { ...COLUMN_WEIGHTS, time: 12, round: 13, session: 10, voidedAt: 12 }

function colgroup(columns, withVoidTime) {
  const keys = ['no', 'time', 'prize', 'gift', 'name', ...(columns.dept ? ['dept'] : []), ...(columns.id ? ['id'] : []), 'round', 'session', ...(withVoidTime ? ['voidedAt'] : [])]
  const weights = withVoidTime ? VOIDED_WEIGHTS : COLUMN_WEIGHTS
  const total = keys.reduce((sum, key) => sum + weights[key], 0)
  return `<colgroup>${keys.map((key) => `<col style="width:${((weights[key] / total) * 100).toFixed(2)}%">`).join('')}</colgroup>`
}

function table(report, rows, withVoidTime) {
  const body = rows.map((w) => `<tr><td class="no">${w.no}</td><td class="time">${esc(w.timeText)}</td><td class="prize">${esc(w.prize)}</td><td class="gift">${esc(w.gift)}</td><td class="name">${esc(w.name)}</td>${identityCells(report.columns, w)}<td class="round">${esc(w.round)}</td><td class="session">${esc(w.session)}</td>${withVoidTime ? `<td class="time">${esc(w.voidedText)}</td>` : ''}</tr>`).join('\n')
  return `<div class="scroll"><table${withVoidTime ? ' class="voided"' : ''}>
${colgroup(report.columns, withVoidTime)}
<thead><tr><th>序號</th><th>中獎時間</th><th>獎項</th><th>獎品</th><th>姓名</th>${identityHeads(report.columns)}<th>輪次</th><th>場次</th>${withVoidTime ? '<th>作廢時間</th>' : ''}</tr></thead>
<tbody>
${body}
</tbody>
</table></div>`
}

const summaryOf = (report) =>
  `共 ${report.winners.length} 位得主${report.voided.length ? ` · 已作廢 ${report.voided.length} 筆` : ''} · 產生時間 ${esc(report.generatedText)}`

/** 列印頁：所有抽獎時間與得主，照時間先後；作廢的記錄列在最後 */
export function reportHtml(report) {
  const winners = report.winners.length ? table(report, report.winners, false) : '<p class="empty">還沒有中獎記錄</p>'
  const voided = report.voided.length
    ? `<h2>已作廢的記錄（不列入得主）</h2>\n${table(report, report.voided, true)}`
    : ''
  return page(`${report.title} 中獎名單`, PRINT_STYLE, `<h1>${esc(report.title)} 中獎名單</h1>
<p class="meta">${summaryOf(report)}</p>
${winners}
${voided}`)
}

const LANDING_STYLE = `
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; padding: 28px 20px; font-family: ${FONT}; color: #f4efff; background: #140f24; line-height: 1.6; }
main { max-width: 440px; margin: 0 auto; }
h1 { margin: 0 0 6px; font-size: 24px; }
p { margin: 0 0 18px; color: #c9c1e0; font-size: 15px; }
a.btn { display: block; margin: 0 0 14px; padding: 16px 18px; border-radius: 14px; background: #f5c76b; color: #1b1530; font-size: 18px; font-weight: 700; text-decoration: none; text-align: center; }
a.btn.alt { background: transparent; color: #f4efff; border: 1px solid #5b4f86; }
small { display: block; margin-top: 18px; color: #9b92b8; font-size: 13px; }
`

/**
 * 手機掃碼後看到的下載頁。
 * @param {{ key: string, pdf: boolean }} options key：分享碼（這台電腦自己開時是空字串）；pdf：能不能產生 PDF（只有桌面版可以）
 */
export function landingHtml(report, { key, pdf }) {
  const query = key ? `?key=${encodeURIComponent(key)}` : ''
  const link = (file, label, alt = false) => `<a class="btn${alt ? ' alt' : ''}" href="${esc(file + query)}">${label}</a>`
  return page(`${report.title} 中獎名單`, LANDING_STYLE, `<main>
<h1>${esc(report.title)}</h1>
<p>中獎名單 · ${summaryOf(report)}</p>
${pdf ? link('records.pdf', '下載 PDF') : ''}
${link('records.xlsx', '下載 Excel')}
${link('print', '直接看名單', true)}
<small>名單會隨著抽獎更新，重新整理這一頁再下載就是最新的。${pdf ? '' : '這台電腦不是用桌面版開的，沒有 PDF；可以開啟「直接看名單」後用瀏覽器的列印功能存成 PDF。'}</small>
</main>`)
}

/** 分享已關閉或連結已更新時看到的頁面 */
export function refusedHtml() {
  return page('中獎名單', LANDING_STYLE, `<main>
<h1>這個連結已經不能用了</h1>
<p>主辦單位已經關閉名單下載，或是換了新的 QR Code。請重新掃描現場最新的 QR Code。</p>
</main>`)
}
