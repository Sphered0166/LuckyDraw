/**
 * 「本輪抽取」要和實際會抽出的人數一致：
 * 一輪抽完、獎品數量或名單變動之後跟著更新；主持人手動調過的人數保留，只收斂到還抽得出來的人數。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
const s = () => useStore.getState()

const prize = (id, name, total) => ({ id, name, gift: '禮物', total, maxDraw: total })
const PRIZES = [prize('a', '頭獎', 1), prize('c', '三等獎', 25), prize('d', '普獎', 30)]
const crowd = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `e${from + i}`, name: `員工${from + i}`, dept: '部門' }))
let seq = 0
/** 抽出 n 位還沒中獎的人，當成一輪的結果 */
function round(prizeId, n) {
  const won = new Set(s().records.map((r) => r.person.id))
  const winners = s().people.filter((p) => !won.has(p.id)).slice(0, n)
  const id = `round-${++seq}`
  return winners.map((person, i) => ({ id: `${id}-${i}`, person, prizeId, prizeName: '獎', gift: '禮物', round: id, time: '2026-01-01T12:00:00.000Z' }))
}

beforeEach(() => {
  s().resetAll()
  s().applyRemote({ people: crowd(100), prizes: PRIZES, records: [], voided: [], selectedPrizeId: 'a', flow: { steps: [], activeStepId: null, slideIndex: 0 } })
  // 三等獎每輪 10 位；普獎一次抽完
  s().setFlow({ ...s().flow, steps: s().flow.steps.map((x) => (x.prizeId === 'c' ? { ...x, batch: 10 } : x)) })
})

test('每輪抽完，本輪人數跟著剩餘名額：25 份、每輪 10 位 → 10、10、5', () => {
  s().setSelectedPrize('c')
  assert.equal(s().batch, 10)
  s().pushRecords(round('c', 10))
  assert.equal(s().batch, 10)
  s().pushRecords(round('c', 10))
  assert.equal(s().batch, 5, '只剩 5 份')
  s().pushRecords(round('c', 5))
  assert.equal(s().batch, 1, '抽完了，顯示最小值')
})

test('設定了每輪人數的獎項：臨時調整（或作廢後只重抽 1 位）只用一輪，之後回到設定', () => {
  s().setSelectedPrize('c')
  s().setBatch(1)
  s().pushRecords(round('c', 1))
  assert.equal(s().batch, 10)
})

test('沒設定每輪人數的獎項：手動調過的人數每輪保留，剩得不夠時才縮小', () => {
  s().setSelectedPrize('d')
  assert.equal(s().batch, 30)
  s().setBatch(8)
  for (let i = 0; i < 3; i++) {
    s().pushRecords(round('d', 8))
    assert.equal(s().batch, i < 2 ? 8 : 6, `第 ${i + 1} 輪之後`)
  }
})

test('沒設定每輪人數、也沒手動調過：每輪之後等於剩餘名額', () => {
  s().applyRemote({ draw: { batchMax: 12 } })
  s().setSelectedPrize('d')
  assert.equal(s().batch, 12, '受每輪人數上限限制')
  s().pushRecords(round('d', 12))
  assert.equal(s().batch, 12)
  s().pushRecords(round('d', 12))
  assert.equal(s().batch, 6, '剩 6 份')
})

test('獎品數量改了：沒手動調過就跟著變，手動調過的保留', () => {
  s().applyRemote({ draw: { batchMax: 100 } }) // 預設的每輪人數上限是 30，放寬才看得出變化
  s().setSelectedPrize('d')
  const withTotal = (total) => s().prizes.map((p) => (p.id === 'd' ? { ...p, total, maxDraw: total } : p))
  assert.ok(s().savePrizes(withTotal(40)).ok)
  assert.equal(s().batch, 40)
  s().setBatch(7)
  assert.ok(s().savePrizes(withTotal(50)).ok)
  assert.equal(s().batch, 7, '手動調過')
  assert.ok(s().savePrizes(withTotal(5)).ok)
  assert.equal(s().batch, 5, '只剩 5 份，抽不出 7 位')
})

test('名單變動：匯入、單筆新增、移除、清除未中獎之後跟著可抽人數', () => {
  s().applyRemote({ people: [] })
  s().setSelectedPrize('d')
  assert.equal(s().batch, 1, '名單是空的')
  s().addPeople(crowd(12))
  assert.equal(s().batch, 12, '匯入 12 人')
  s().addPerson({ name: '臨時加入' })
  assert.equal(s().batch, 13, '單筆新增')
  assert.ok(s().removePerson('e0').ok)
  assert.equal(s().batch, 12, '移除一人')
  s().removePeople(['e1', 'e2'])
  assert.equal(s().batch, 10, '一次移除兩人')
  s().addPeople(crowd(100, 100))
  assert.equal(s().batch, 30, '人夠多時等於名額')
  s().clearPending()
  assert.equal(s().batch, 1, '清除未中獎名單後沒有人可抽')
})

test('名單變動不會改掉手動調過的人數，除非抽不出那麼多人', () => {
  s().setSelectedPrize('d')
  s().setBatch(6)
  s().addPeople(crowd(5, 500))
  assert.equal(s().batch, 6)
  s().removePeople(s().people.slice(4).map((p) => p.id))
  assert.equal(s().batch, 4, '名單只剩 4 人')
})

test('作廢記錄：手動調過的人數保留；原本跟著名額的繼續跟著', () => {
  s().setSelectedPrize('d')
  s().setBatch(5)
  s().pushRecords(round('d', 5))
  s().pushRecords(round('d', 5))
  assert.equal(s().batch, 5)
  assert.ok(s().voidRecords([s().records[0].id]).ok)
  assert.equal(s().batch, 5, '退回 1 個名額，不會跳成全部剩餘名額')

  s().setSelectedPrize('a')
  s().pushRecords(round('a', 1))
  assert.equal(s().batch, 1)
  assert.ok(s().voidRecords([s().records.at(-1).id]).ok)
  assert.equal(s().batch, 1)
})


test('匯入時把名單整份換掉：手動調過的本輪人數不會被中途的空名單重設', () => {
  s().setSelectedPrize('d')
  s().setBatch(5)
  assert.deepEqual(s().swapPeople(s().people.map((p) => p.id), crowd(200, 1000)), { removed: 100, added: 200 })
  assert.equal(s().people.length, 200)
  assert.equal(s().batch, 5)
})

test('匯入時把名單整份換掉：沒手動調過的本輪人數跟著新名單', () => {
  s().setSelectedPrize('d')
  assert.equal(s().batch, 30)
  s().swapPeople(s().people.map((p) => p.id), crowd(12, 1000))
  assert.equal(s().batch, 12)
})

test('調整每輪上限或中獎次數：沒手動調過的本輪人數跟著變，調回來也會變回來；手動調過的保留', () => {
  s().setSelectedPrize('d')
  assert.equal(s().batch, 30)
  s().updateDraw({ batchMax: 5 })
  assert.equal(s().batch, 5)
  s().updateDraw({ batchMax: 30 })
  assert.equal(s().batch, 30)

  // 100 人只剩 1 人沒中過：放寬成每人 2 次後又抽得出整輪
  s().pushRecords(round('c', 25))
  s().applyRemote({ people: s().people.slice(0, 26) })
  s().setSelectedPrize('d')
  assert.equal(s().batch, 1)
  s().updateDraw({ maxWinsPerPerson: 2 })
  assert.equal(s().batch, 26)

  s().setBatch(3)
  s().updateDraw({ batchMax: 20 })
  s().updateDraw({ confetti: false })
  assert.equal(s().batch, 3, '手動調過')
})

test('調整分區：手動調過的本輪人數保留；沒調過的跟著可抽人數', () => {
  s().setSelectedPrize('d')
  s().setBatch(5)
  s().setPeopleZones(new Map([['e1', ['新人']]]))
  assert.equal(s().batch, 5, '改一個人的分區')
  s().setPrizeZones('d', ['新人'])
  assert.equal(s().batch, 1, '只剩 1 人可抽：收斂')
  s().setPeopleZones(new Map([['e2', ['新人']], ['e3', ['新人']]]))
  assert.equal(s().batch, 3)
})
