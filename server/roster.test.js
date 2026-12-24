/** 名單設定：這次名單有哪些欄位、事先設定的分區、單筆新增人員 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { parsePeople, peopleToCsv, recordsToCsv } from '../src/lib/csv.ts'
import { activeZoneFilter, listZones, suspectedDuplicates } from '../src/lib/zones.ts'
import { buildPerson, normalizeRoster, openRelayUsing, planZoneRename, renamedZones, rosterColumns, zoneUsage } from '../src/lib/roster.ts'
import { computeStageWallLayout } from '../src/lib/stageLayout.ts'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore, deptCoverageOn } = await import(
  `data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`
)
const s = () => useStore.getState()

const ALL = { hasId: true, hasDept: true, zones: [] }
const NAME_ONLY = { hasId: false, hasDept: false, zones: [] }
const amy = { id: '001', name: '王小美', dept: '業務部' }
const bob = { id: '002', name: '陳大明', dept: '研發部', zones: ['資深'] }
const prize = (id, zones) => ({ id, name: `獎${id}`, gift: '禮物', total: 5, maxDraw: 5, ...(zones ? { zones } : {}) })

/* ---------------------------- 欄位設定 ---------------------------- */

test('名單設定：舊資料沒有這項設定時，工號與部門都算有、沒有預設分區', () => {
  assert.deepEqual(normalizeRoster(undefined), ALL)
  assert.deepEqual(normalizeRoster({ hasId: false }), { hasId: false, hasDept: true, zones: [] })
  assert.deepEqual(normalizeRoster({ zones: [' 資深 ', '資深', '', 3, '新人'] }).zones, ['資深', '新人'], '分區去空白、去重複、略過不合法的值')
})

test('欄位順序：沒有表頭時依勾選的欄位排列', () => {
  assert.deepEqual(rosterColumns(ALL), ['name', 'dept', 'id'])
  assert.deepEqual(rosterColumns({ ...ALL, hasDept: false }), ['name', 'id'])
  assert.deepEqual(rosterColumns({ ...ALL, hasId: false }), ['name', 'dept'])
  assert.deepEqual(rosterColumns(NAME_ONLY), ['name'])
})

test('匯入：沒有部門欄時，第二欄就是工號', () => {
  const { people } = parsePeople('王小美,001\n陳大明,002', [], { fields: { id: true, dept: false } })
  assert.deepEqual(people, [{ id: '001', name: '王小美', dept: '' }, { id: '002', name: '陳大明', dept: '' }])
})

test('匯入：沒有工號欄時不讀工號，同一人以姓名與部門判斷', () => {
  const result = parsePeople('王小美,業務部,001\n王小美,業務部,009\n王小美,研發部', [], { fields: { id: false, dept: true } })
  assert.equal(result.added, 2)
  assert.equal(result.merged, 1)
  assert.ok(result.people.every((p) => p.id !== '001' && p.id !== '009'), '第三欄不當成工號')
})

test('匯入：只有姓名時每行一人，表頭裡的工號與部門欄也不讀', () => {
  const plain = parsePeople('王小美\n陳大明\n王小美', [], { fields: { id: false, dept: false } })
  assert.deepEqual(plain.people.map((p) => [p.name, p.dept]), [['王小美', ''], ['陳大明', '']])
  assert.equal(plain.merged, 1)
  const withHeader = parsePeople('工號,姓名,部門,分區\nA1,王小美,業務部,資深', [], { fields: { id: false, dept: false } })
  assert.equal(withHeader.people[0].name, '王小美')
  assert.equal(withHeader.people[0].dept, '')
  assert.notEqual(withHeader.people[0].id, 'A1')
  assert.deepEqual(withHeader.people[0].zones, ['資深'])
  const known = parsePeople('王小美', [amy], { fields: { id: false, dept: false } })
  assert.deepEqual([known.added, known.merged], [0, 1], '名單中的人原本有部門也一樣，同名就是同一人')
})

test('匯入：沒指定欄位時維持原本的「姓名,部門,工號」', () => {
  assert.deepEqual(parsePeople('王小美,業務部,001', []).people, [amy])
})

/* ---------------------------- 分區清單 ---------------------------- */

test('分區清單：事先設定的排最前面，名單與獎項用到的接在後面，未分區排最後', () => {
  assert.deepEqual(listZones([amy, bob], [prize('a', ['主管'])], ['新人', '資深']), ['新人', '資深', '主管', ''])
  assert.deepEqual(listZones([], [], ['新人']), ['新人'], '還沒有人也要列出')
  assert.deepEqual(listZones([bob], []), ['資深'], '沒有事先設定時維持原本的結果')
})

test('分區使用情形：列出人數、限定這個分區的獎項與接力環節', () => {
  const flow = { steps: [
    { id: 'r1', kind: 'relay', title: '接力一', relay: { order: 'relay', zone: '資深', prizeIds: [] } },
    { id: 'r2', kind: 'relay', title: '接力二', relay: { order: 'relay', zone: null, prizeIds: [] } },
  ] }
  const usage = zoneUsage('資深', { people: [amy, bob], prizes: [prize('a', ['資深', '新人']), prize('b')], flow })
  assert.deepEqual(usage, { people: 1, prizes: ['獎a'], relays: ['接力一'] })
})

test('名單篩選：選的分區被刪掉就當作沒選；「未分區」即使暫時沒有人也維持，不會自己跳回全部', () => {
  assert.equal(activeZoneFilter('資深', ['資深', '新人']), '資深')
  assert.equal(activeZoneFilter('已刪除', ['資深']), null)
  assert.equal(activeZoneFilter(null, ['資深']), null)
  assert.equal(activeZoneFilter('', ['資深']), '', '最後一位未分區的人被分好之後，清單應該是空的，而不是變成全部的人')
})

test('疑似重複：名單沒有部門欄時只看姓名', () => {
  const twins = [amy, { id: '009', name: '王小美', dept: '研發部' }, bob]
  assert.deepEqual([...suspectedDuplicates(twins)], [], '有部門欄：不同部門是不同人')
  assert.deepEqual([...suspectedDuplicates(twins, false)].sort(), ['001', '009'])
})

/* ---------------------------- 單筆新增 ---------------------------- */

test('單筆新增：依欄位設定建立人員，沒填工號就自動產生', () => {
  const made = buildPerson({ name: ' 林小華 ', dept: '行政部', id: '', zones: ['資深', '資深', ''] }, [amy], ALL, () => 'auto1')
  assert.deepEqual(made, { ok: true, person: { id: 'auto1', name: '林小華', dept: '行政部', zones: ['資深'] } })
  const bare = buildPerson({ name: '林小華', dept: '行政部', id: 'X9' }, [amy], NAME_ONLY, () => 'auto2')
  assert.deepEqual(bare, { ok: true, person: { id: 'auto2', name: '林小華', dept: '' } }, '沒勾選的欄位不存')
})

test('單筆新增：沒有姓名、工號已被使用、或已有同一個人時不加入並說明原因', () => {
  assert.equal(buildPerson({ name: '  ' }, [], ALL).ok, false)
  const sameId = buildPerson({ name: '林小華', id: '001' }, [amy], ALL)
  assert.equal(sameId.ok, false)
  assert.match(sameId.reason, /001.*王小美/)
  assert.equal(buildPerson({ name: '王小美', id: '1' }, [amy], ALL).ok, false, 'Excel 去掉開頭的 0 也算同一人')
  const sameName = buildPerson({ name: '王 小美', dept: '業務部' }, [amy], ALL)
  assert.equal(sameName.ok, false)
  assert.match(sameName.reason, /王小美/)
  assert.equal(buildPerson({ name: '王小美', dept: '研發部' }, [amy], ALL).ok, true, '同名不同部門是不同人')
  assert.equal(buildPerson({ name: '王小美', dept: '業務部', id: '777' }, [amy], ALL).ok, true, '同名同部門但工號不同，由使用者自行判斷')
  assert.equal(buildPerson({ name: '王小美' }, [amy], NAME_ONLY).ok, false, '只有姓名時同名就是同一人')
})

/* ---------------------------- 匯出 ---------------------------- */

test('匯出名單：只包含勾選的欄位，開頭是公式符號的內容不會被試算表當成公式', () => {
  const evil = { id: '=1+1', name: '@SUM(A1)', dept: '+部門' }
  assert.equal(peopleToCsv([bob, evil], ALL), '\uFEFF"姓名","部門","工號","分區"\r\n"陳大明","研發部","002","資深"\r\n"\'@SUM(A1)","\'+部門","\'=1+1",""')
  assert.equal(peopleToCsv([bob], NAME_ONLY), '\uFEFF"姓名","分區"\r\n"陳大明","資深"')
  const cell = (name) => peopleToCsv([{ id: '1', name, dept: '' }], NAME_ONLY).split('\r\n')[1].split(',')[0]
  for (const lead of ['\t', '\r', '\n', '＝', '＋', '－', '＠', '-']) {
    assert.equal(cell(`${lead}cmd`), `"'${lead}cmd"`, `開頭是 ${JSON.stringify(lead)}`)
  }
  assert.equal(cell('王-小明'), '"王-小明"', '符號不在開頭的不動')
})

test('匯出中獎名單：沒勾選的欄位不輸出', () => {
  const record = { id: 'r', person: bob, prizeId: 'a', prizeName: '特等獎', gift: '汽車', round: '第 1 輪', time: 0 }
  const header = (fields) => recordsToCsv([record], fields).split('\r\n')[0]
  assert.equal(header(), '\uFEFF"姓名","部門","工號","獎項","獎品","輪次","中獎時間","場次"')
  assert.equal(header(NAME_ONLY), '\uFEFF"姓名","獎項","獎品","輪次","中獎時間","場次"')
  assert.ok(!recordsToCsv([record], NAME_ONLY).includes('002'))
})

/* ---------------------------- 大螢幕 ---------------------------- */

test('大螢幕卡片：名單沒有工號時不留工號那一行', () => {
  const input = { count: 8, width: 1490, height: 680, isWinners: true }
  assert.equal(computeStageWallLayout(input).hideId, false, '有工號時這個人數會顯示工號')
  const noId = computeStageWallLayout({ ...input, showId: false })
  assert.equal(noId.hideId, true)
  assert.ok(noId.avatarSize >= computeStageWallLayout(input).avatarSize)
})

/* ---------------------------- store ---------------------------- */

beforeEach(() => {
  s().resetAll()
  s().applyRemote({ people: [amy, bob], prizes: [prize('a'), prize('b', ['資深'])], records: [], selectedPrizeId: 'a', roster: ALL })
})

test('store：名單設定會存檔、同步，舊資料沒有這項設定時不影響', () => {
  s().updateRoster({ hasId: false })
  assert.deepEqual(s().roster, { hasId: false, hasDept: true, zones: [] })
  assert.deepEqual(s().exportData().roster, s().roster)
  s().applyRemote({ people: [amy] })
  assert.equal(s().roster.hasId, false, '沒帶設定的同步不會改回預設')
  s().applyRemote({ roster: { hasDept: false, zones: ['新人'] } })
  assert.deepEqual(s().roster, { hasId: true, hasDept: false, zones: ['新人'] })
  const before = s().roster
  s().applyRemote({ roster: { hasId: true, hasDept: false, zones: ['新人'] } })
  assert.equal(s().roster, before, '內容沒變的同步不換物件，畫面不用重畫')
})

test('store：新增分區；空白或重複的名稱不接受', () => {
  assert.deepEqual(s().addZone(' 新人 '), { ok: true })
  assert.deepEqual(s().roster.zones, ['新人'])
  assert.equal(s().addZone('').ok, false)
  assert.equal(s().addZone('新人').ok, false)
  assert.equal(s().addZone('資深').ok, false, '名單裡已經有人用的分區也算重複')
})

test('store：分區名稱不能含有分隔符號，否則勾選時會被拆成兩個分區', () => {
  for (const name of ['研發/業務', '甲、乙', 'A,B', 'A|B', 'A；B']) {
    const res = s().addZone(name)
    assert.equal(res.ok, false, name)
    assert.match(res.reason, /符號/)
  }
  assert.deepEqual(s().roster.zones, [])
  assert.equal(s().addZone('研發 業務').ok, true, '空白可以')
})

test('store：刪除分區會把人移出該分區；還有獎項或接力限定它時不能刪', () => {
  s().addZone('新人')
  s().setPeopleZones(new Map([['001', ['新人', '資深']]]))
  const done = s().removeZone('新人')
  assert.deepEqual(done, { ok: true, people: 1 })
  assert.deepEqual(s().people.find((p) => p.id === '001').zones, ['資深'])
  assert.ok(!s().roster.zones.includes('新人'))
  const blocked = s().removeZone('資深')
  assert.equal(blocked.ok, false)
  assert.match(blocked.reason, /獎b/)
  assert.deepEqual(s().people.find((p) => p.id === '002').zones, ['資深'], '被擋下時名單不變')
})

test('接力場次：抽到一半（含暫停中）的場次用到某分區時找得出來，抽完的不算', () => {
  const sessions = [
    { title: '第一場', step: 'finished', zone: '資深' },
    { title: '第二場', step: 'gift', zone: '新人' },
    { title: '第三場', step: 'order', zone: null },
  ]
  assert.equal(openRelayUsing('新人', sessions), '第二場')
  assert.equal(openRelayUsing('資深', sessions), null, '抽完的場次不擋')
  assert.equal(openRelayUsing('主管', sessions), null)
  assert.equal(openRelayUsing('新人', [{ title: '舊版', step: 'gift' }]), null, '舊資料沒有分區欄位時不誤判')
})

const relayFlow = () => {
  const flow = JSON.parse(JSON.stringify(s().flow))
  flow.steps = [
    { id: 'r1', kind: 'relay', title: '接力一', relay: { order: 'relay', zone: '資深', prizeIds: ['a'] } },
    { id: 'r2', kind: 'relay', title: '接力二', relay: { order: 'relay', zone: null, prizeIds: ['a'] } },
  ]
  return flow
}

test('store：分區改名會一起改名單、獎項、分區清單與接力環節，其他分區與順序不變', () => {
  s().addZone('新人')
  s().setPeopleZones(new Map([['001', ['資深', '新人']]]))
  s().applyRemote({ flow: relayFlow() })
  assert.deepEqual(s().roster.zones, ['新人', '資深'])

  assert.deepEqual(s().renameZone('資深', ' 老鳥 '), { ok: true, people: 2 })
  assert.deepEqual(s().people.map((p) => p.zones), [['老鳥', '新人'], ['老鳥']])
  assert.deepEqual(s().prizes.map((p) => p.zones), [undefined, ['老鳥']])
  assert.deepEqual(s().roster.zones, ['新人', '老鳥'])
  assert.deepEqual(s().flow.steps.map((step) => step.relay?.zone), ['老鳥', null])
})

test('分區改名前的檢查：回傳整理過的新名稱，或不能改的原因', () => {
  const data = { people: [amy, bob], prizes: [prize('a', ['新人'])], roster: ALL }
  assert.deepEqual(planZoneRename(data, '資深', ' 老鳥 '), { ok: true, zone: '老鳥' })
  assert.deepEqual(planZoneRename(data, '資深', '資深'), { ok: true, zone: '資深' })
  assert.match(planZoneRename(data, '資深', '新人').reason, /已經有/)
  assert.match(planZoneRename(data, '主管', '老鳥').reason, /找不到/)
})

test('畫面上記住的分區（篩選、已點選的分區）在改名後跟著換', () => {
  assert.deepEqual(renamedZones(['新人', '資深'], '資深', '老鳥'), ['新人', '老鳥'])
  assert.deepEqual(renamedZones(['新人'], '資深', '老鳥'), ['新人'])
})

test('store：刪除不存在的分區會回報找不到，不會顯示成已刪除', () => {
  const res = s().removeZone('早就改名了')
  assert.equal(res.ok, false)
  assert.match(res.reason, /找不到/)
})

test('store：只有獎項用到、還沒記進分區清單的分區也能改名', () => {
  s().setPeopleZones(new Map([['002', []]]))

  s().applyRemote({ roster: ALL })
  assert.deepEqual(s().renameZone('資深', '老鳥'), { ok: true, people: 0 })
  assert.deepEqual(s().prizes[1].zones, ['老鳥'])
  assert.deepEqual(s().roster.zones, ['老鳥'])
})

test('store：分區改名不接受空白、分隔符號、別的分區已經在用的名稱，也不能改不存在的分區', () => {
  s().addZone('新人')
  const before = { people: s().people, prizes: s().prizes, roster: s().roster, flow: s().flow }
  const cases = [
    ['資深', '  ', /請輸入/],
    ['資深', '甲、乙', /符號/],
    ['資深', '新人', /已經有/],
    ['資深', '新 人', /已經有/],
    ['不存在', '主管', /找不到/],
    ['', '主管', /找不到/],
  ]
  for (const [from, to, reason] of cases) {
    const res = s().renameZone(from, to)
    assert.equal(res.ok, false, `${from} → ${to}`)
    assert.match(res.reason, reason)
  }
  assert.deepEqual({ people: s().people, prizes: s().prizes, roster: s().roster, flow: s().flow }, before)
  assert.equal(s().people, before.people, '被擋下時不換物件，不會觸發存檔')
})

test('store：分區改名可以只改大小寫或全半形；名稱沒變時什麼都不動', () => {
  s().addPeople([{ id: '003', name: '林小華', dept: '', zones: ['vip'] }])
  assert.deepEqual(s().renameZone('vip', 'VIP'), { ok: true, people: 1 })
  assert.deepEqual(s().people.find((p) => p.id === '003').zones, ['VIP'])
  assert.deepEqual(s().roster.zones, ['VIP'])
  const people = s().people
  assert.deepEqual(s().renameZone('VIP', 'VIP'), { ok: true, people: 0 })
  assert.equal(s().people, people)
})

test('store：分區改名不會改掉手動調過的本輪人數，也不影響誰能抽', () => {
  s().setSelectedPrize('b')
  s().setBatch(1)
  s().renameZone('資深', '老鳥')
  assert.equal(s().batch, 1)
  assert.equal(s().selectedPrizeId, 'b')
})

test('store：名單用到的分區會記進分區清單，最後一個人移出後分區仍在', () => {
  s().setPeopleZones(new Map([['002', []]]))
  assert.deepEqual(s().roster.zones, ['資深'])
  s().addPeople([{ id: '003', name: '林小華', dept: '', zones: ['主管'] }])
  assert.deepEqual(s().roster.zones, ['資深', '主管'])
})

test('store：單筆新增人員，重複時回報原因且名單不變', () => {
  const added = s().addPerson({ name: '林小華', dept: '行政部', id: '003', zones: ['資深'] })
  assert.equal(added.ok, true)
  assert.deepEqual(s().people.at(-1), { id: '003', name: '林小華', dept: '行政部', zones: ['資深'] })
  const again = s().addPerson({ name: '別人', id: '003' })
  assert.equal(again.ok, false)
  assert.equal(s().people.length, 3)
})

test('store：單筆新增不會改掉手動調過的本輪人數', () => {
  s().setBatch(1)
  s().addPerson({ name: '臨時加入' })
  assert.equal(s().batch, 1)
})

test('store：匯入舊版備份（沒有名單設定）時回到預設，不沿用目前活動的設定', () => {
  s().updateRoster({ hasId: false, hasDept: false })
  s().addZone('新人')
  s().importBackup({ people: [amy], prizes: [prize('a')], records: [] })
  assert.deepEqual(s().roster, ALL)
  s().importBackup({ people: [amy], roster: { hasId: false, hasDept: true, zones: ['主管'] } })
  assert.deepEqual(s().roster, { hasId: false, hasDept: true, zones: ['主管'] }, '新版備份照備份裡的設定')
})

test('store：名單沒有部門欄時，抽獎不套用部門保底', () => {
  assert.equal(deptCoverageOn(s()), true)
  s().updateRoster({ hasDept: false })
  assert.equal(deptCoverageOn(s()), false)
  s().updateRoster({ hasDept: true })
  s().updateDraw({ deptCoverage: false })
  assert.equal(deptCoverageOn(s()), false)
})
