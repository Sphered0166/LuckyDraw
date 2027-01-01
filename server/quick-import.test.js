/**
 * 快速匯入：一份 Excel 活頁簿，用工作表區分「獎項」與各個人員分區，一次設定好獎項、名單與分區。
 * 這裡測的是把工作表內容變成匯入計畫的規則；檔案的讀寫在 xlsx.test.js。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { planQuickImport } from '../src/lib/quickImport.ts'

let n = 0
const newId = () => `id${++n}`
const plan = (sheets, current) => {
  n = 0
  return planQuickImport(sheets, newId, current)
}
const PRIZE_HEAD = ['獎項名稱', '獎品', '數量', '最大抽出量', '開放分區']
const PEOPLE_HEAD = ['姓名', '部門', '工號']
const names = (people) => people.map((p) => p.name)

test('獎項工作表：一列一個獎項；最大抽出量留白就是全部抽；開放分區可以寫多個', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['特等獎', '汽車', '1', '', '資深'], ['二等獎', '耳機', '10', '8', ''], ['三等獎', '禮盒', '30']] },
    { name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] },
  ])
  assert.equal(res.ok, true)
  assert.deepEqual(res.plan.prizes, [
    { id: 'id1', name: '特等獎', gift: '汽車', total: 1, maxDraw: 1, zones: ['資深'] },
    { id: 'id2', name: '二等獎', gift: '耳機', total: 10, maxDraw: 8 },
    { id: 'id3', name: '三等獎', gift: '禮盒', total: 30, maxDraw: 30 },
  ])
})

test('同一個獎項寫成好幾列：變成「多種獎品」；獎項名稱留白（Excel 合併儲存格）算上一列的獎項', () => {
  const res = plan([{ name: '獎項', rows: [PRIZE_HEAD, ['加碼獎', '禮券', '5'], ['', '保溫杯', '3'], ['加碼獎', '雨傘', '2'], ['頭獎', '電視', '1']] }])
  assert.equal(res.ok, true)
  const [bonus, top] = res.plan.prizes
  assert.deepEqual([bonus.name, bonus.total, bonus.maxDraw], ['加碼獎', 10, 10])
  assert.deepEqual(bonus.giftItems.map((g) => [g.name, g.qty]), [['禮券', 5], ['保溫杯', 3], ['雨傘', 2]])
  assert.equal(new Set(bonus.giftItems.map((g) => g.id)).size, 3)
  assert.deepEqual([top.name, top.gift, top.giftItems], ['頭獎', '電視', undefined])
})

test('獎項的表頭寫法有彈性，欄位順序不限；獎品留白就用獎項名稱', () => {
  const res = plan([{ name: '獎項設定', rows: [['數量', '獎項'], ['3', '幸運獎']] }])
  assert.deepEqual(res.plan.prizes, [{ id: 'id1', name: '幸運獎', gift: '幸運獎', total: 3, maxDraw: 3 }])
})

test('獎項填錯：指出是哪一列、哪裡不對，整份不匯入', () => {
  const bad = (rows) => plan([{ name: '獎項', rows: [PRIZE_HEAD, ...rows] }])
  assert.match(bad([['頭獎', '電視', '兩台']]).reason, /獎項.*第 2 列.*數量/)
  assert.match(bad([['頭獎', '電視', '0']]).reason, /第 2 列.*數量/)
  assert.match(bad([['頭獎', '電視', '1.5']]).reason, /第 2 列.*數量/)
  assert.match(bad([['頭獎', '電視', '2', '3']]).reason, /第 2 列.*最大抽出量/)
  assert.match(bad([['', '電視', '2']]).reason, /第 2 列.*獎項名稱/)
  assert.match(plan([{ name: '獎項', rows: [['頭獎', '電視', '1']] }]).reason, /第一列.*獎項名稱.*數量/)
  assert.match(plan([{ name: '獎項', rows: [PRIZE_HEAD] }]).reason, /獎項.*沒有/)
})

test('其他工作表都是名單：工作表名稱就是分區；「名單」「全部」這類名稱與預設的工作表名稱不分區', () => {
  const res = plan([
    { name: '說明', rows: [['這一頁不會匯入'], ['姓名', '部門', '工號'], ['不是人', '說明', '999']] },
    { name: '名單', rows: [PEOPLE_HEAD, ['林志明', '業務部', '004']] },
    { name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001'], ['李小華', '市場部', '002']] },
    { name: '新人', rows: [PEOPLE_HEAD, ['陳大同', '市場部', '003']] },
    { name: '工作表1', rows: [PEOPLE_HEAD, ['張三', '財務部', '005']] },
    { name: '空的分區', rows: [PEOPLE_HEAD] },
  ])
  assert.equal(res.ok, true)
  assert.equal(res.plan.prizes, null, '檔案裡沒有獎項工作表：獎項維持目前的')
  assert.deepEqual(res.plan.people, [
    { id: '004', name: '林志明', dept: '業務部' },
    { id: '001', name: '王小明', dept: '研發部', zones: ['資深'] },
    { id: '002', name: '李小華', dept: '市場部', zones: ['資深'] },
    { id: '003', name: '陳大同', dept: '市場部', zones: ['新人'] },
    { id: '005', name: '張三', dept: '財務部' },
  ])
  assert.deepEqual(res.plan.roster, { hasId: true, hasDept: true, zones: ['資深', '新人', '空的分區'] })
})

test('同一個人出現在好幾個分區的工作表：只算一個人，屬於多個分區；「分區」欄也算', () => {
  const res = plan([
    { name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] },
    { name: '主管', rows: [['工號', '姓名', '部門', '分區'], ['1', '王小明', '研發部', ''], ['002', '李小華', '市場部', 'VIP、資深']] },
  ])
  assert.deepEqual(res.plan.people, [
    { id: '001', name: '王小明', dept: '研發部', zones: ['資深', '主管'] },
    { id: '002', name: '李小華', dept: '市場部', zones: ['VIP', '資深', '主管'] },
  ])
  assert.deepEqual(res.plan.roster.zones, ['資深', '主管', 'VIP'])
})

test('名單有沒有部門、工號：看工作表的欄位決定', () => {
  const nameOnly = plan([{ name: '名單', rows: [['姓名'], ['王小明'], ['李小華']] }])
  assert.deepEqual(names(nameOnly.plan.people), ['王小明', '李小華'])
  assert.deepEqual([nameOnly.plan.roster.hasId, nameOnly.plan.roster.hasDept], [false, false])

  const noId = plan([{ name: '名單', rows: [['姓名', '部門'], ['王小明', '研發部']] }])
  assert.deepEqual([noId.plan.roster.hasId, noId.plan.roster.hasDept], [false, true])
})

test('獎項限定的分區對到名單的分區：大小寫、全形半形不同也認得；沒有人的分區會提醒', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['特等獎', '汽車', '1', '', 'vip、貴賓']] },
    { name: 'VIP', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] },
  ])
  assert.deepEqual(res.plan.prizes[0].zones, ['VIP', '貴賓'])
  assert.deepEqual(res.plan.roster.zones, ['VIP', '貴賓'])
  assert.ok(res.plan.warnings.some((w) => /特等獎.*貴賓.*沒有人/.test(w)))
})

test('名單裡工號相同但姓名不同的人不匯入，並列在提醒裡；名額比可抽的人多也提醒', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['普獎', '禮券', '5']] },
    { name: '名單', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001'], ['王大明', '研發部', '001'], ['李小華', '市場部', '002']] },
  ])
  assert.deepEqual(names(res.plan.people), ['王小明', '李小華'])
  assert.ok(res.plan.warnings.some((w) => /名單.*001.*王小明.*王大明/.test(w)))
  assert.ok(res.plan.warnings.some((w) => /普獎.*5.*2 人/.test(w)))
})

test('摘要：幾個獎項、今晚抽出幾個名額、幾個人、每個分區幾人', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['特等獎', '汽車', '1'], ['普獎', '禮券', '20', '10']] },
    { name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] },
    { name: '名單', rows: [PEOPLE_HEAD, ['李小華', '市場部', '002']] },
  ])
  assert.deepEqual(res.plan.summary, { prizes: 2, slots: 11, relays: 0, people: 2, unzoned: 1, zones: [{ name: '資深', count: 1 }] })
})

test('什麼都沒有的檔案：說明原因', () => {
  assert.match(plan([]).reason, /沒有/)
  assert.match(plan([{ name: '說明', rows: [['只有說明']] }]).reason, /沒有/)
  assert.match(plan([{ name: '資深', rows: [PEOPLE_HEAD] }]).reason, /沒有/)
})

test('下載的範本本身可以直接匯入：獎項、名單、分區都讀得出來，沒有任何提醒', async () => {
  const { buildTemplate } = await import('./quick-import.js')
  const { readWorkbook } = await import('./xlsx.js')
  const sheets = await readWorkbook(await buildTemplate())
  assert.deepEqual(sheets.map((s) => s.name), ['說明', '獎項', '設定', '名單', '資深同仁', '主管'])
  const res = plan(sheets)
  assert.equal(res.ok, true)
  assert.deepEqual(res.plan.warnings, [])
  assert.deepEqual(res.plan.summary, {
    prizes: 5, slots: 11, relays: 1, people: 13, unzoned: 8,
    zones: [{ name: '資深同仁', count: 4 }, { name: '主管', count: 3 }],
  })
  // 範本示範了每一種設定：分輪抽、接力（多種獎品）、限定分區、同一個人屬於兩個分區、抽獎規則
  const [grand, first, second, senior, bonus] = res.plan.prizes.map((p) => p.id)
  assert.deepEqual(res.plan.draws, [
    { kind: 'relay', title: '', order: 'relay', zone: null, prizeIds: [bonus] },
    { kind: 'lottery', prizeId: senior },
    { kind: 'lottery', prizeId: second, batch: 2 },
    { kind: 'lottery', prizeId: first },
    { kind: 'lottery', prizeId: grand },
  ])
  assert.deepEqual(res.plan.settings, { maxWinsPerPerson: 1, winnerSort: 'dept' })
  assert.deepEqual(res.plan.people.filter((p) => p.zones?.length === 2).map((p) => [p.name, p.zones]), [
    ['吳一諾', ['資深同仁', '主管']],
    ['胡俊傑', ['資深同仁', '主管']],
  ])
  assert.deepEqual(res.plan.prizes.map((p) => p.name), ['特等獎', '一等獎', '二等獎', '資深感謝獎', '加碼獎'])
  assert.deepEqual(res.plan.prizes[3].zones, ['資深同仁'])
  assert.deepEqual(res.plan.prizes[4].giftItems.map((g) => [g.name, g.qty]), [['禮券 1000 元', 2], ['保溫杯', 1]])
  assert.equal(res.plan.people[0].id, '0001', '工號開頭的 0 要留著')
  assert.deepEqual(res.plan.roster, { hasId: true, hasDept: true, zones: ['資深同仁', '主管'] })
})

test('確認視窗的說明：寫出會換掉什麼、保留什麼，以及要留意的地方', async () => {
  const { describePlan } = await import('../src/lib/quickImport.ts')
  const current = { prizes: [{ id: 'a', name: '舊獎', gift: '禮', total: 50, maxDraw: 50, zones: ['舊分區'] }], people: [{ id: '1', name: '甲', dept: '' }] }
  const full = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['特等獎', '汽車', '1'], ['普獎', '禮券', '5']] },
    { name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] },
    { name: '名單', rows: [PEOPLE_HEAD, ['李小華', '市場部', '002']] },
  ]).plan
  const text = describePlan(full, current)
  assert.match(text, /獎項：換成檔案裡的 2 個獎項（共抽出 6 個名額）.*目前的 1 個獎項/)
  assert.match(text, /名單：換成檔案裡的 2 人（資深 1 人、未分區 1 人）.*目前的 1 人/)
  assert.match(text, /請留意：\n· 「普獎」要抽出 5 個名額，但能抽的只有 2 人/)
  assert.match(text, /無法復原/)

  const peopleOnly = plan([{ name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] }]).plan
  const kept = describePlan(peopleOnly, current)
  assert.match(kept, /獎項：檔案裡沒有「獎項」工作表，維持目前的 1 個獎項/)
  // 只換名單時，和留下來的獎項對不起來的地方也要提醒
  assert.match(kept, /「舊獎」開放的分區「舊分區」在名單裡沒有人/)
  assert.match(kept, /「舊獎」要抽出 50 個名額，但能抽的只有 0 人/)

  const prizesOnly = plan([{ name: '獎項', rows: [PRIZE_HEAD, ['特等獎', '汽車', '1']] }]).plan
  assert.match(describePlan(prizesOnly, current), /名單：檔案裡沒有名單工作表，維持目前的 1 人/)

  const many = { ...full, warnings: Array.from({ length: 12 }, (_, i) => `提醒 ${i + 1}`) }
  const clipped = describePlan(many, current)
  assert.ok(clipped.includes('提醒 8') && !clipped.includes('提醒 9'))
  assert.match(clipped, /另外還有 4 項/)
})

/* ---------------- 審查後補上的情境 ---------------- */

test('「序號」欄不是工號：每個工作表各自從 1 編號很常見，不能因此把別的工作表的人當成重複', async () => {
  const res = plan([
    { name: '業務', rows: [['序號', '姓名'], ['1', '王一'], ['2', '王二']] },
    { name: '研發', rows: [['序號', '姓名'], ['1', '李一'], ['2', '李二']] },
  ])
  assert.deepEqual(names(res.plan.people), ['王一', '王二', '李一', '李二'])
  assert.equal(res.plan.roster.hasId, false)
  assert.deepEqual(res.plan.warnings, [])

  const both = plan([{ name: '名單', rows: [['序號', '姓名', '員工編號'], ['1', '王一', 'A01'], ['2', '王二', 'A02']] }])
  assert.deepEqual(both.plan.people.map((p) => p.id), ['A01', 'A02'])

  // 貼上 CSV 匯入也一樣：有真正的工號欄時用它，不用序號
  const { parsePeople } = await import('../src/lib/csv.ts')
  assert.deepEqual(parsePeople('序號,姓名,員工編號\n1,王一,A01\n2,王二,A02', []).people.map((p) => p.id), ['A01', 'A02'])
  // 只有序號的 CSV 維持原本的行為（當成編號）
  assert.deepEqual(parsePeople('序號,姓名\n7,王一', []).people.map((p) => p.id), ['7'])
})

test('同一個人在沒有工號（或沒有部門）的工作表先出現：不管工作表怎麼排，都只算一個人', () => {
  const idLater = plan([
    { name: '資深', rows: [['姓名'], ['王小明']] },
    { name: '名單', rows: [['姓名', '工號'], ['王小明', '001'], ['李小華', '002']] },
  ])
  assert.deepEqual(idLater.plan.people, [{ id: '001', name: '王小明', dept: '', zones: ['資深'] }, { id: '002', name: '李小華', dept: '' }])
  assert.deepEqual(idLater.plan.roster, { hasId: true, hasDept: false, zones: ['資深'] })

  const deptLater = plan([
    { name: '甲區', rows: [['姓名'], ['王小明']] },
    { name: '乙區', rows: [['姓名', '部門'], ['王小明', '研發部']] },
  ])
  assert.equal(deptLater.plan.people.length, 1)
  assert.deepEqual([deptLater.plan.people[0].dept, deptLater.plan.people[0].zones], ['研發部', ['乙區', '甲區']])
  assert.deepEqual(deptLater.plan.roster.zones, ['甲區', '乙區'], '分區清單照工作表的順序')
})

test('多種獎品的獎項不能設最大抽出量：指出是哪一列，不會默默忽略', () => {
  const bad = plan([{ name: '獎項', rows: [PRIZE_HEAD, ['加碼獎', '禮券', '5', '2'], ['加碼獎', '杯', '1']] }])
  assert.equal(bad.ok, false)
  assert.match(bad.reason, /第 2 列.*「加碼獎」.*多種獎品.*最大抽出量/)
  const later = plan([{ name: '獎項', rows: [PRIZE_HEAD, ['加碼獎', '禮券', '5'], ['', '杯', '3', '1']] }])
  assert.match(later.reason, /第 3 列.*「加碼獎」.*多種獎品.*最大抽出量/)
})

test('工作表名稱含有分區的分隔符號：不能當分區名稱，說明要改名', () => {
  const res = plan([{ name: '業務、行銷', rows: [PEOPLE_HEAD, ['王小明', '業務部', '001']] }])
  assert.equal(res.ok, false)
  assert.match(res.reason, /工作表「業務、行銷」.*分區名稱.*改/)
})

test('只匯入獎項時，開放分區對到目前已經有的分區寫法', () => {
  const sheets = [{ name: '獎項', rows: [PRIZE_HEAD, ['特等獎', '汽車', '1', '', 'vip、新分區']] }]
  n = 0
  const res = planQuickImport(sheets, newId, { zones: ['VIP', '資深'] })
  assert.deepEqual(res.plan.prizes[0].zones, ['VIP', '新分區'])
  assert.equal(res.plan.roster, null)
})

test('名單的「分區」欄填「未分區」：代表不屬於任何分區，不會多出一個叫未分區的分區', () => {
  const res = plan([{ name: '名單', rows: [['姓名', '工號', '分區'], ['王小明', '001', '未分區'], ['李小華', '002', '資深、不分區']] }])
  assert.deepEqual(res.plan.people, [{ id: '001', name: '王小明', dept: '' }, { id: '002', name: '李小華', dept: '', zones: ['資深'] }])
  assert.deepEqual(res.plan.roster.zones, ['資深'])
})

test('多種獎品的開放分區只寫在後面的列：整個獎項都會限定，要提醒', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['加碼獎', '禮券', '1'], ['', '杯', '1', '', '資深']] },
    { name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001'], ['李小華', '研發部', '002']] },
  ])
  assert.deepEqual(res.plan.prizes[0].zones, ['資深'])
  assert.ok(res.plan.warnings.some((w) => /「加碼獎」.*第 3 列.*整個獎項.*資深/.test(w)), JSON.stringify(res.plan.warnings))
})

test('只換名單時，流程裡接力環節指定的分區在新名單沒有人：提醒', async () => {
  const { describePlan } = await import('../src/lib/quickImport.ts')
  const peopleOnly = plan([{ name: '資深', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001']] }]).plan
  const current = {
    prizes: [{ id: 'a', name: '普獎', gift: '禮', total: 1, maxDraw: 1 }],
    people: [],
    flow: { steps: [
      { id: 's1', kind: 'relay', title: '壓軸接力', relay: { order: 'relay', zone: '舊分區', prizeIds: ['a'] } },
      { id: 's2', kind: 'relay', title: '', relay: { order: 'list', zone: '資深', prizeIds: ['a'] } },
      { id: 's3', kind: 'relay', title: '不分區接力', relay: { order: 'list', zone: null, prizeIds: ['a'] } },
    ] },
  }
  const text = describePlan(peopleOnly, current)
  assert.match(text, /接力環節「壓軸接力」指定的分區「舊分區」在名單裡沒有人/)
  assert.ok(!/不分區接力|「資深」在名單裡沒有人/.test(text))
})

test('表頭寫成 constructor 這類字：不會被當成認得的欄位', () => {
  const res = plan([{ name: '名單', rows: [['constructor', '姓名', 'toString'], ['x', '王小明', 'y']] }])
  assert.deepEqual(res.plan.people.map((p) => [p.name, p.dept]), [['王小明', '']])
  assert.match(plan([{ name: '獎項', rows: [['constructor', '獎項名稱', '數量'], ['x', '頭獎', '1']] }]).plan.prizes[0].name, /頭獎/)
})

test('名單超過人數上限：讀到一半就停，不會把整份都處理完才說太多', () => {
  const rows = [['姓名', '工號'], ...Array.from({ length: 20001 }, (_, i) => [`員工${i}`, `N${i}`])]
  const res = plan([{ name: '名單', rows }])
  assert.equal(res.ok, false)
  assert.match(res.reason, /最多 20000 人/)
})

/* ---------------- 怎麼抽：每輪抽幾位、接力 ---------------- */

const DRAW_HEAD = ['獎項名稱', '獎品', '數量', '最大抽出量', '開放分區', '每輪抽幾位', '抽獎方式', '接力場次']
const drawsOf = (rows, extra = []) => plan([{ name: '獎項', rows: [DRAW_HEAD, ...rows] }, ...extra])
const byName = (res) => Object.fromEntries(res.plan.prizes.map((p) => [p.name, p.id]))

test('每輪抽幾位：留白是一次抽完；填了就分輪；不小於名額等於一次抽完（名額照最大抽出量）', () => {
  const res = drawsOf([['頭獎', '車', '1'], ['二獎', '機', '30', '', '', '10'], ['三獎', '盒', '50', '20', '', '20'], ['四獎', '券', '8', '', '', '99']])
  assert.equal(res.ok, true)
  const id = byName(res)
  // 現場由小獎抽到大獎
  assert.deepEqual(res.plan.draws, [
    { kind: 'lottery', prizeId: id.四獎 },
    { kind: 'lottery', prizeId: id.三獎 },
    { kind: 'lottery', prizeId: id.二獎, batch: 10 },
    { kind: 'lottery', prizeId: id.頭獎 },
  ])
  assert.equal(res.plan.batchMax, 20, '一輪最多要抽 20 位（三獎一次抽完）')
  assert.match(drawsOf([['頭獎', '車', '5', '', '', '兩位']]).reason, /第 2 列.*每輪抽幾位/)
  assert.match(drawsOf([['頭獎', '車', '5', '', '', '0']]).reason, /第 2 列.*每輪抽幾位/)
})

test('一次抽一千位：一輪要抽幾位會帶出來，讓「每輪人數上限」跟著調高；超過兩千位照上限分輪並提醒', () => {
  const big = drawsOf([['普獎', '禮券', '1000']])
  assert.deepEqual(big.plan.draws, [{ kind: 'lottery', prizeId: big.plan.prizes[0].id }])
  assert.equal(big.plan.batchMax, 1000)
  const huge = drawsOf([['普獎', '禮券', '5000']])
  assert.deepEqual(huge.plan.draws, [{ kind: 'lottery', prizeId: huge.plan.prizes[0].id, batch: 2000 }])
  assert.equal(huge.plan.batchMax, 2000)
  assert.ok(huge.plan.warnings.some((w) => /普獎.*5000.*2000.*3 輪/.test(w)))
})

test('抽獎方式填「接力」：這些獎項放進同一場接力，排在場內最小的獎項那個位置', () => {
  const res = drawsOf([['頭獎', '車', '1'], ['加碼甲', '券', '3', '', '', '', '接力'], ['普獎', '盒', '5'], ['加碼乙', '杯', '2', '', '', '', '接力抽獎']])
  const id = byName(res)
  assert.deepEqual(res.plan.draws, [
    { kind: 'relay', title: '', order: 'relay', zone: null, prizeIds: [id.加碼甲, id.加碼乙] },
    { kind: 'lottery', prizeId: id.普獎 },
    { kind: 'lottery', prizeId: id.頭獎 },
  ])
  assert.equal(res.plan.summary.relays, 1)
})

test('接力的出場順序：照名單順序、隨機排序；寫法有彈性', () => {
  const order = (text) => drawsOf([['加碼', '券', '3', '', '', '', text]]).plan.draws[0].order
  assert.equal(order('接力（照名單順序）'), 'list')
  assert.equal(order('接力照名單'), 'list')
  assert.equal(order('照名單順序'), 'list')
  assert.equal(order('接力（隨機排序）'), 'shuffle')
  assert.equal(order('接力 隨機'), 'shuffle')
  assert.equal(order('第一抽隨機排序'), 'shuffle')
  assert.equal(order('接力抽下一位'), 'relay')
  assert.equal(order('ＲＥＬＡＹ'), 'relay')
  assert.equal(drawsOf([['普獎', '券', '3', '', '', '', '一般']]).plan.draws[0].kind, 'lottery')
  assert.match(drawsOf([['普獎', '券', '3', '', '', '', '擲骰子']]).reason, /第 2 列.*抽獎方式.*擲骰子.*接力/)
})

test('接力場次：名稱一樣的獎項同一場，不一樣的分成好幾場；只填場次沒填抽獎方式也算接力', () => {
  const res = drawsOf([
    ['甲', '1', '1', '', '', '', '接力', '上半場'],
    ['乙', '2', '2', '', '', '', '接力（隨機排序）', '下半場'],
    ['丙', '3', '3', '', '', '', '', '上半場'],
    ['丁', '4', '4', '', '', '', '接力', '下半場'],
    ['戊', '5', '5'],
  ])
  const id = byName(res)
  assert.deepEqual(res.plan.draws, [
    { kind: 'lottery', prizeId: id.戊 },
    { kind: 'relay', title: '下半場', order: 'shuffle', zone: null, prizeIds: [id.乙, id.丁] },
    { kind: 'relay', title: '上半場', order: 'relay', zone: null, prizeIds: [id.甲, id.丙] },
  ])
  assert.equal(res.plan.summary.relays, 2)
})

test('同一場接力的出場順序前後寫得不一樣：指出是哪兩列，整份不匯入', () => {
  const res = drawsOf([['甲', '1', '1', '', '', '', '接力（照名單順序）'], ['乙', '2', '2', '', '', '', '接力（隨機排序）']])
  assert.equal(res.ok, false)
  assert.match(res.reason, /第 2 列與第 3 列.*出場順序.*接力場次/)
})

test('接力場次的參加分區：場內每個獎項都只開放給同一個分區時就是那個分區，否則不分區', () => {
  const people = [{ name: '主管', rows: [PEOPLE_HEAD, ['王小明', '研發部', '001'], ['李小華', '研發部', '002']] }, { name: '名單', rows: [PEOPLE_HEAD, ['陳大同', '研發部', '003']] }]
  const same = drawsOf([['甲', '1', '1', '', '主管', '', '接力'], ['乙', '2', '1', '', '主管', '', '接力']], people)
  assert.equal(same.plan.draws[0].zone, '主管')
  const mixed = drawsOf([['甲', '1', '1', '', '主管', '', '接力'], ['乙', '2', '1', '', '', '', '接力']], people)
  assert.equal(mixed.plan.draws[0].zone, null)
})

test('接力不適用「每輪抽幾位」、一般抽獎不適用「接力場次」：提醒，不擋匯入', () => {
  const res = drawsOf([['甲', '1', '5', '', '', '2', '接力'], ['乙', '2', '5', '', '', '', '一般', '上半場']])
  assert.equal(res.ok, true)
  assert.ok(res.plan.warnings.some((w) => /甲.*接力.*每輪抽幾位/.test(w)))
  assert.ok(res.plan.warnings.some((w) => /乙.*不是接力.*接力場次/.test(w)))
  assert.deepEqual(res.plan.draws.map((d) => d.kind), ['lottery', 'relay'])
})

test('多種獎品的獎項也能分輪抽或接力：抽法寫在哪一列都可以，但前後不能不一樣', () => {
  const res = drawsOf([['加碼獎', '禮券', '4'], ['加碼獎', '保溫杯', '2', '', '', '3'], ['接力獎', '甲', '1', '', '', '', '接力'], ['', '乙', '1']])
  const id = byName(res)
  assert.deepEqual(res.plan.draws, [
    { kind: 'relay', title: '', order: 'relay', zone: null, prizeIds: [id.接力獎] },
    { kind: 'lottery', prizeId: id.加碼獎, batch: 3 },
  ])
  const clash = drawsOf([['加碼獎', '禮券', '4', '', '', '2'], ['加碼獎', '保溫杯', '2', '', '', '3']])
  assert.match(clash.reason, /第 3 列.*加碼獎.*不一樣/)
  const method = drawsOf([['加碼獎', '禮券', '4', '', '', '', '接力'], ['加碼獎', '保溫杯', '2', '', '', '', '一般']])
  assert.match(method.reason, /第 3 列.*加碼獎.*不一樣/)
})

test('舊的五欄範本照樣能匯入：沒有新欄位就是全部一般抽獎、一次抽完', () => {
  const res = plan([{ name: '獎項', rows: [PRIZE_HEAD, ['頭獎', '車', '1'], ['普獎', '券', '30']] }])
  assert.deepEqual(res.plan.draws.map((d) => [d.kind, d.batch]), [['lottery', undefined], ['lottery', undefined]])
  assert.equal(res.plan.batchMax, 30)
  assert.equal(res.plan.settings, null)
})

/* ---------------- 「設定」工作表 ---------------- */

test('「設定」工作表：每人最多中獎次數、得主名單排序；留白的項目不動；不認得的項目提醒', () => {
  const prizes = { name: '獎項', rows: [PRIZE_HEAD, ['頭獎', '車', '1']] }
  const res = plan([prizes, { name: '設定', rows: [['項目', '內容', '說明'], ['每人最多中獎次數', '2', '說明文字'], ['得主名單排序', '工號'], ['主持人', '小王']] }])
  assert.deepEqual(res.plan.settings, { maxWinsPerPerson: 2, winnerSort: 'id' })
  assert.ok(res.plan.warnings.some((w) => /設定.*第 4 列.*主持人/.test(w)))
  const blank = plan([prizes, { name: '抽獎規則', rows: [['每人最多中獎次數', ''], ['得主名單排序', '照分區']] }])
  assert.deepEqual(blank.plan.settings, { winnerSort: 'zone' })
  assert.equal(plan([prizes, { name: '設定', rows: [['項目', '內容']] }]).plan.settings, null)
  for (const [text, sort] of [['部門', 'dept'], ['姓名', 'name'], ['抽出順序', 'draw'], ['不排序', 'draw']]) {
    assert.equal(plan([prizes, { name: '設定', rows: [['得主名單排序', text]] }]).plan.settings.winnerSort, sort)
  }
})

test('「設定」填錯：指出是哪一列；只有「設定」沒有獎項與名單不算可以匯入的檔案', () => {
  const prizes = { name: '獎項', rows: [PRIZE_HEAD, ['頭獎', '車', '1']] }
  assert.match(plan([prizes, { name: '設定', rows: [['每人最多中獎次數', '0']] }]).reason, /設定.*第 1 列.*1 到 20/)
  assert.match(plan([prizes, { name: '設定', rows: [['每人最多中獎次數', '很多']] }]).reason, /第 1 列/)
  assert.match(plan([prizes, { name: '設定', rows: [['項目', '內容'], ['得主名單排序', '身高']] }]).reason, /第 2 列.*部門、工號/)
  assert.match(plan([{ name: '設定', rows: [['每人最多中獎次數', '2']] }]).reason, /沒有可以匯入/)
  assert.match(plan([prizes, { name: '設定', rows: [] }, { name: '抽獎規則', rows: [] }]).reason, /設定工作表只能有一個/)
})

/* ---------------- 分區重疊 ---------------- */

test('好幾個獎項限定的分區是同一批人：各自看都夠，合起來不夠，要提醒最多抽得出幾個', () => {
  const sheets = (extra = []) => [
    { name: '獎項', rows: [PRIZE_HEAD, ['A 區獎', 'a', '2', '', 'A'], ['B 區獎', 'b', '2', '', 'B']] },
    { name: 'A', rows: [PEOPLE_HEAD, ['甲', '一', '1'], ['乙', '一', '2']] },
    { name: 'B', rows: [PEOPLE_HEAD, ['甲', '一', '1'], ['乙', '一', '2']] },
    ...extra,
  ]
  const res = plan(sheets())
  assert.deepEqual(res.plan.people.map((p) => p.zones), [['A', 'B'], ['A', 'B']])
  assert.equal(res.plan.warnings.length, 1)
  assert.match(res.plan.warnings[0], /合計要抽出 4 個名額.*每人最多中獎 1 次.*最多只抽得出 2 個/)
  // 每人可以中兩次就抽得滿：檔案的「設定」優先，其次是程式目前的設定
  assert.deepEqual(plan(sheets([{ name: '設定', rows: [['每人最多中獎次數', '2']] }])).plan.warnings, [])
  assert.deepEqual(plan(sheets(), { maxWins: 2 }).plan.warnings, [])
})

test('部分重疊而且抽得滿：不提醒', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['A 區獎', 'a', '2', '', 'A'], ['B 區獎', 'b', '1', '', 'B'], ['全體獎', 'c', '1']] },
    { name: 'A', rows: [PEOPLE_HEAD, ['甲', '一', '1'], ['乙', '一', '2'], ['丙', '一', '3']] },
    { name: 'B', rows: [PEOPLE_HEAD, ['丙', '一', '3'], ['丁', '一', '4']] },
  ])
  assert.deepEqual(res.plan.warnings, [])
})

/* ---------------- 其他 ---------------- */

test('表頭上面有標題列或空白列：往下找幾列，列號照 Excel 的算', () => {
  const res = plan([
    { name: '獎項', rows: [['2027 尾牙獎項'], [], PRIZE_HEAD, ['頭獎', '車', '1'], ['普獎', '券', '0']] },
    { name: '名單', rows: [['參加名單（共 1 人）'], PEOPLE_HEAD, ['王小明', '研發部', '001']] },
  ])
  assert.match(res.reason, /第 5 列.*數量/)
  const ok = plan([{ name: '名單', rows: [['參加名單'], [], PEOPLE_HEAD, ['王小明', '研發部', '001']] }])
  assert.deepEqual(names(ok.plan.people), ['王小明'])
  // 表頭太下面（前面超過五列有內容的列）就不找了
  const far = plan([{ name: '名單', rows: [['a'], ['b'], ['c'], ['d'], ['e'], PEOPLE_HEAD, ['王小明', '研發部', '001']] }])
  assert.equal(far.ok, false)
})

test('獎項名稱超過 20 個字：只取前面，並提醒', () => {
  const long = '超級無敵霹靂豪華終極年度感謝特別加碼獎項'
  const res = plan([{ name: '獎項', rows: [PRIZE_HEAD, [long + '之一', '車', '1']] }])
  assert.equal(res.plan.prizes[0].name, (long + '之一').slice(0, 20))
  assert.ok(res.plan.warnings.some((w) => /第 2 列.*超過 20 個字/.test(w)))
})

test('確認視窗：寫出怎麼抽、抽獎規則，以及「每輪人數上限」會調高到多少', async () => {
  const { describePlan } = await import('../src/lib/quickImport.ts')
  const res = plan([
    { name: '獎項', rows: [DRAW_HEAD, ['頭獎', '車', '1'], ['普獎', '券', '1000'], ['二獎', '機', '30', '', '', '10'], ['加碼', '杯', '3', '', '', '', '接力', '壓軸']] },
    { name: '設定', rows: [['每人最多中獎次數', '2'], ['得主名單排序', '部門']] },
  ])
  const current = { prizes: [], people: Array.from({ length: 2000 }, (_, i) => ({ id: String(i), name: `員工${i}`, dept: '' })), draw: { batchMax: 30, maxWinsPerPerson: 1 } }
  const text = describePlan(res.plan, current)
  assert.match(text, /抽法：接力抽獎「壓軸」（加碼）；「二獎」每輪 10 位；其餘獎項一次抽完/)
  assert.match(text, /抽獎規則：每人最多中獎 2 次；得主名單分頁時照「部門」排。「每輪人數上限」會從 30 人調高到 1000 人/)
  // 上限已經夠大就不提
  assert.doesNotMatch(describePlan(res.plan, { ...current, draw: { batchMax: 2000, maxWinsPerPerson: 1 } }), /每輪人數上限/)
})

/* ---------------- 審查後補上的情況 ---------------- */

test('抽獎方式寫「隨機」「電腦隨機」是一般抽獎，不是接力；沒寫「接力」的順序字樣看不懂就擋下', () => {
  const kind = (text) => drawsOf([['普獎', '券', '3', '', '', '', text]]).plan.draws[0].kind
  for (const text of ['隨機', '隨機抽獎', '電腦隨機', '一般抽獎（隨機）', '一般（批次）']) assert.equal(kind(text), 'lottery', text)
  assert.match(drawsOf([['普獎', '券', '3', '', '', '', '隨機排序']]).reason, /抽獎方式.*隨機排序/)
  // 兩種都沾到的寫法不猜
  assert.match(drawsOf([['普獎', '券', '3', '', '', '', '一般接力']]).reason, /抽獎方式.*一般接力/)
})

test('每人可以中好幾次時：單一獎項人數不夠但分輪抽得完只是提醒；真正抽不滿的差額仍要算出來', () => {
  const five = (prefix, base) => Array.from({ length: 5 }, (_, i) => [`${prefix}${i}`, '一', String(base + i)])
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['A', 'a', '10', '', 'Y'], ['B', 'b', '5', '', 'X'], ['C', 'c', '5', '', 'X'], ['D', 'd', '1', '', 'X']] },
    { name: '設定', rows: [['每人最多中獎次數', '2']] },
    { name: 'X', rows: [PEOPLE_HEAD, ...five('甲', 100)] },
    { name: 'Y', rows: [PEOPLE_HEAD, ...five('乙', 200)] },
  ])
  const text = res.plan.warnings.join('\n')
  assert.match(text, /「A」要抽出 10 個名額，但能抽的只有 5 人.*同一個人/)
  assert.doesNotMatch(text, /「A」.*最多只抽得出/)
  assert.match(text, /合計要抽出 21 個名額.*每人最多中獎 2 次.*最多只抽得出 20 個/)
})

test('每人可以中好幾次、單一獎項還是抽不滿：寫出最多抽得出幾個，不再重複提醒合計', () => {
  const res = plan([
    { name: '獎項', rows: [PRIZE_HEAD, ['A', 'a', '10', '', 'Y']] },
    { name: '設定', rows: [['每人最多中獎次數', '2']] },
    { name: 'Y', rows: [PEOPLE_HEAD, ['甲', '一', '1'], ['乙', '一', '2']] },
  ])
  assert.equal(res.plan.warnings.length, 1)
  assert.match(res.plan.warnings[0], /「A」要抽出 10 個名額，但能抽的只有 2 人.*最多抽出 4 個/)
})

test('提醒的文字有長度上限：幾百筆工號衝突只列前幾筆', () => {
  const rows = Array.from({ length: 400 }, (_, i) => [`某某某${i}`, '一', '777'])
  const res = plan([{ name: '名單', rows: [PEOPLE_HEAD, ...rows] }])
  const longest = Math.max(...res.plan.warnings.map((w) => w.length))
  assert.ok(longest <= 400, `最長的提醒 ${longest} 個字`)
  assert.match(res.plan.warnings.join('\n'), /等 \d+ 筆/)
})

test('只有獎項工作表時，開放分區的數量一樣有上限', () => {
  const zones = Array.from({ length: 60 }, (_, i) => `區${i}`)
  const res = plan([{ name: '獎項', rows: [PRIZE_HEAD, ['A', 'a', '1', '', zones.slice(0, 30).join('、')], ['B', 'b', '1', '', zones.slice(30).join('、')]] }])
  assert.equal(res.ok, false)
  assert.match(res.reason, /分區有 60 個，最多 50 個/)
})

test('抽獎方式「每種獎品分開抽」：多種獎品的獎項一輪抽一種；每輪上限照最多的那一種；只有一種獎品時提醒並照一般抽獎', async () => {
  const { describePlan } = await import('../src/lib/quickImport.ts')
  const res = drawsOf([
    ['頭獎', '車', '1', '', '', '', '每種獎品分開抽'],
    ['加碼獎', '禮券', '40', '', '', '', '分開抽'],
    ['', '保溫杯', '25'],
    ['普獎', '盒', '10'],
  ])
  assert.equal(res.ok, true)
  const id = byName(res)
  assert.deepEqual(res.plan.draws, [
    { kind: 'lottery', prizeId: id.普獎 },
    { kind: 'lottery', prizeId: id.加碼獎, eachGift: true },
    { kind: 'lottery', prizeId: id.頭獎 },
  ])
  assert.equal(res.plan.batchMax, 40, '一輪最多抽 40 位（禮券），不是整個獎項的 65 位')
  assert.match(res.plan.warnings.join('\n'), /「頭獎」只有一種獎品.*分開抽/)
  assert.match(describePlan(res.plan, { prizes: [], people: [] }), /抽法：.*「加碼獎」每種獎品分開抽/)
})

test('每種獎品分開抽又填了每輪抽幾位：提醒沒有用到；和接力寫在同一個獎項的不同列算衝突', () => {
  const res = drawsOf([['加碼獎', '禮券', '4', '', '', '2', '每種獎品分開抽'], ['', '保溫杯', '2']])
  assert.match(res.plan.warnings.join('\n'), /「加碼獎」.*分開抽.*每輪抽幾位.*沒有用到/)
  assert.deepEqual(res.plan.draws, [{ kind: 'lottery', prizeId: byName(res).加碼獎, eachGift: true }])
  const clash = drawsOf([['加碼獎', '禮券', '4', '', '', '', '分開抽'], ['加碼獎', '保溫杯', '2', '', '', '', '接力']])
  assert.match(clash.reason, /第 3 列.*加碼獎.*不一樣/)
  const mixed = drawsOf([['加碼獎', '禮券', '4', '', '', '', '分開抽'], ['加碼獎', '保溫杯', '2', '', '', '', '一般']])
  assert.match(mixed.reason, /第 3 列.*加碼獎.*不一樣/)
})
