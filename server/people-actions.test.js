/**
 * 名單頁按鈕背後的流程（移除、一次移除多人、載入示範名單、修改資料），接上真正的資料 store 來測：
 * 什麼時候要先問、取消時什麼都不能動、已中獎的人動不了、改工號前要先向伺服器確認。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { addDemoPeople, removeDemoPeople, removeListedPeople, removeOnePerson, submitPersonEdit } from '../src/lib/peopleActions.ts'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore, winnerIds } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
const s = () => useStore.getState()

const roster = { hasId: true, hasDept: true, zones: [] }
const people = [
  { id: '001', name: '王小明', dept: '研發部' },
  { id: '002', name: '李小華', dept: '市場部' },
  { id: '003', name: '陳大同', dept: '市場部' },
]
const win = (id, person) => ({ id, person, prizeId: 'p', prizeName: '普獎', gift: '禮物', round: id, time: '2026-01-01T12:00:00.000Z' })

beforeEach(() => {
  s().resetAll()
  s().applyRemote({ people, prizes: [{ id: 'p', name: '普獎', gift: '禮物', total: 5, maxDraw: 5 }], records: [win('r1', people[2])], voided: [], roster })
})

/** 畫面上的確認框與提示：answer 是使用者按了確認還是取消 */
function page(answer = true) {
  const log = { asked: [], info: [], error: [] }
  const tools = {
    ask: async (options) => {
      log.asked.push(options)
      return answer
    },
    info: (text) => log.info.push(text),
    error: (text) => log.error.push(text),
  }
  return { log, tools }
}
const ids = () => s().people.map((p) => p.id)
const removeOne = (person, tools) => removeOnePerson(person, { roster: s().roster, won: winnerIds(s().records).has(person.id), remove: s().removePerson }, tools)

test('移除一個人：先確認，說明是誰；取消就不動，確認才移除', async () => {
  const cancel = page(false)
  assert.equal(await removeOne(people[0], cancel.tools), false)
  assert.deepEqual(ids(), ['001', '002', '003'])
  assert.equal(cancel.log.asked.length, 1)
  assert.match(cancel.log.asked[0].title, /王小明/)
  assert.match(cancel.log.asked[0].message, /王小明 · 研發部 · 001/)
  assert.equal(cancel.log.asked[0].danger, true)

  const ok = page(true)
  assert.equal(await removeOne(people[0], ok.tools), true)
  assert.deepEqual(ids(), ['002', '003'])
})

test('移除一個人：已有中獎記錄的人不問也不移除，說明要先作廢記錄', async () => {
  const { log, tools } = page(true)
  assert.equal(await removeOne(people[2], tools), false)
  assert.deepEqual(ids(), ['001', '002', '003'])
  assert.equal(log.asked.length, 0)
  assert.match(log.error[0], /中獎記錄.*作廢/)
})

test('移除一個人：確認的說明只列出名單有的欄位', async () => {
  const { log, tools } = page(false)
  await removeOnePerson(people[0], { roster: { hasId: false, hasDept: false }, won: false, remove: s().removePerson }, tools)
  assert.match(log.asked[0].message, /^王小明 之後/)
})

test('一次移除列表上的人：說清楚移除幾位、保留幾位；已中獎的人留著；取消就不動', async () => {
  const winners = winnerIds(s().records)
  const cancel = page(false)
  assert.equal(await removeListedPeople(s().people, winners, s().removePeople, cancel.tools), 0)
  assert.deepEqual(ids(), ['001', '002', '003'])
  assert.match(cancel.log.asked[0].title, /2 人/)
  assert.match(cancel.log.asked[0].message, /已中獎的 1 人保留/)

  const ok = page(true)
  assert.equal(await removeListedPeople(s().people, winners, s().removePeople, ok.tools), 2)
  assert.deepEqual(ids(), ['003'])
  assert.deepEqual(ok.log.info, ['已移除 2 人'])

  // 列表上只剩已中獎的人：沒有人可以移除，不必問
  const none = page(true)
  assert.equal(await removeListedPeople(s().people, winners, s().removePeople, none.tools), 0)
  assert.equal(none.log.asked.length, 0)
})

test('載入示範名單：名單是空的直接加；已經有人時先確認，取消就不加', async () => {
  let loaded = 0
  const load = () => { loaded += 1 }
  const empty = page(false)
  assert.equal(await addDemoPeople(0, load, empty.tools), true)
  assert.deepEqual([loaded, empty.log.asked.length], [1, 0])

  const cancel = page(false)
  assert.equal(await addDemoPeople(3, load, cancel.tools), false)
  assert.equal(loaded, 1)
  assert.match(cancel.log.asked[0].message, /目前的 3 人/)

  const ok = page(true)
  assert.equal(await addDemoPeople(3, load, ok.tools), true)
  assert.equal(loaded, 2)
})

/** 修改視窗用到的外部動作；calls 記下向伺服器問了什麼、順序如何 */
function sources({ online = true, sessions = [], onReload = () => {}, hasId = true } = {}) {
  const calls = []
  return {
    calls,
    deps: {
      hasId,
      online,
      reload: async () => {
        calls.push('reload')
        onReload()
      },
      relaySessions: async () => {
        calls.push('sessions')
        return sessions
      },
      personNow: (id) => s().people.find((p) => p.id === id),
      update: (id, input) => s().updatePerson(id, input),
    },
  }
}

test('修改資料：只改姓名或部門時不必問伺服器，直接存進名單', async () => {
  const { calls, deps } = sources({ sessions: [{ title: '加碼接力' }] })
  const res = await submitPersonEdit(people[0], { name: '王曉明', dept: '設計部', id: '001' }, deps)
  assert.equal(res.ok, true)
  assert.deepEqual(calls, [])
  assert.deepEqual(s().people[0], { id: '001', name: '王曉明', dept: '設計部' })
})

test('修改資料：改工號前先同步最新資料、再確認沒有接力場次；有場次就擋下，名單不動', async () => {
  const blocked = sources({ sessions: [{ title: '加碼接力' }] })
  const res = await submitPersonEdit(people[0], { name: '王小明', dept: '研發部', id: '0010' }, blocked.deps)
  assert.equal(res.ok, false)
  assert.match(res.reason, /加碼接力.*工號/)
  assert.deepEqual(blocked.calls, ['reload', 'sessions'])
  assert.deepEqual(ids(), ['001', '002', '003'])

  const free = sources()
  assert.equal((await submitPersonEdit(people[0], { name: '王小明', dept: '研發部', id: '0010' }, free.deps)).ok, true)
  assert.deepEqual(ids(), ['0010', '002', '003'])
})

test('修改資料：連不到抽獎服務時不改工號', async () => {
  const { deps } = sources({ sessions: null })
  const res = await submitPersonEdit(people[0], { name: '王小明', dept: '研發部', id: '0010' }, deps)
  assert.match(res.reason, /連不到/)
  assert.deepEqual(ids(), ['001', '002', '003'])
})

test('修改資料：同步之後才知道別台剛抽出他，工號就不能改', async () => {
  const { deps } = sources({ onReload: () => s().applyRemote({ records: [...s().records, win('r2', people[0])] }) })
  const res = await submitPersonEdit(people[0], { name: '王小明', dept: '研發部', id: '0010' }, deps)
  assert.equal(res.ok, false)
  assert.match(res.reason, /中獎記錄/)
  assert.deepEqual(ids(), ['001', '002', '003'])
})

test('修改資料：視窗開著的期間別的視窗改了同一個人，只送出自己改過的欄位', async () => {
  const { deps } = sources({ onReload: () => s().applyRemote({ people: s().people.map((p) => (p.id === '001' ? { ...p, dept: '設計部' } : p)) }) })
  const res = await submitPersonEdit(people[0], { name: '王小明', dept: '研發部', id: '0010' }, deps)
  assert.equal(res.ok, true)
  assert.deepEqual(s().people[0], { id: '0010', name: '王小明', dept: '設計部' })
})

test('修改資料：資料只存在這個瀏覽器時沒有伺服器可問；名單沒有工號欄時不會動到工號', async () => {
  const local = sources({ online: false, sessions: [{ title: '不會問到' }] })
  assert.equal((await submitPersonEdit(people[0], { name: '王小明', dept: '研發部', id: '0010' }, local.deps)).ok, true)
  assert.deepEqual(local.calls, [])

  s().applyRemote({ roster: { hasId: false, hasDept: true, zones: [] } })
  const noId = sources({ hasId: false, sessions: [{ title: '不會問到' }] })
  assert.equal((await submitPersonEdit(people[1], { name: '李曉華', dept: '市場部', id: '999' }, noId.deps)).ok, true)
  assert.deepEqual(noId.calls, [])
  assert.deepEqual(s().people.find((p) => p.name === '李曉華'), { id: '002', name: '李曉華', dept: '市場部' })
})

test('修改資料：視窗開著的期間他被別的視窗移除了，說明找不到人', async () => {
  const { deps } = sources()
  s().applyRemote({ people: people.slice(1) })
  const res = await submitPersonEdit(people[0], { name: '王曉明', dept: '研發部', id: '001' }, deps)
  assert.equal(res.ok, false)
  assert.match(res.reason, /找不到/)
})

/* ---------------- 一鍵刪除示範名單 ---------------- */

const demo = { id: '0001', name: '陳子涵', dept: '市場部' }
const demo2 = { id: '0002', name: '林子涵', dept: '研發部' }
const removeDemo = (tools, voidWins = async (list) => {
  const res = s().voidRecords(list, { removePeople: true })
  return res.ok ? { ok: true, removedPeople: res.removedPeople } : res
}) => removeDemoPeople({ people: s().people, records: s().records, voidWins, removePeople: s().removePeople }, tools)

test('刪除示範名單：沒有人中過獎時按一下就刪除，正式人員不動', async () => {
  s().applyRemote({ people: [...people, demo, demo2] })
  const { log, tools } = page()
  assert.equal(await removeDemo(tools), 2)
  assert.deepEqual(ids(), ['001', '002', '003'])
  assert.equal(log.asked.length, 0)
  assert.equal(await removeDemo(tools), 0)
  assert.deepEqual(log.info, ['已刪除 2 位示範資料', '名單裡沒有示範資料'])
})

test('刪除示範名單：試抽中過獎的先確認，記錄一併作廢；正式人員的中獎記錄保留', async () => {
  s().applyRemote({ people: [...people, demo, demo2], records: [win('r1', people[2]), win('r2', demo), win('r3', demo)] })
  const no = page(false)
  assert.equal(await removeDemo(no.tools), 0)
  assert.equal(s().people.length, 5)
  assert.equal(s().records.length, 3)
  assert.match(no.log.asked[0].message, /1 位.*2 筆/)

  assert.equal(await removeDemo(page().tools), 2)
  assert.deepEqual(ids(), ['001', '002', '003'])
  assert.deepEqual(s().records.map((r) => r.id), ['r1'])
  assert.deepEqual(s().voided.map((r) => r.id), ['r2', 'r3'])
})

test('刪除示範名單：作廢失敗（例如正在抽獎）時什麼都不刪，說明原因', async () => {
  s().applyRemote({ people: [...people, demo, demo2], records: [win('r2', demo)] })
  const { log, tools } = page()
  assert.equal(await removeDemo(tools, async () => ({ ok: false, reason: '抽獎進行中' })), 0)
  assert.equal(s().people.length, 5)
  assert.deepEqual(log.error, ['抽獎進行中'])
})
