/**
 * 快速匯入的套用：確認之後把計畫裡的獎項、名單與分區換上去。
 * 檔案裡沒有的部分維持原樣；已經開始抽獎（有中獎記錄）就不能匯入。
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

const prize = (id, name, total, extra = {}) => ({ id, name, gift: `${name}的獎品`, total, maxDraw: total, ...extra })
const person = (id, name, zones) => ({ id, name, dept: '研發部', ...(zones ? { zones } : {}) })
const slides = { id: 'open', title: '開場簡報', kind: 'slides', slideAssetIds: ['a.png'], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: null }
const lottery = (id, prizeId) => ({ id, title: '', kind: 'lottery', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId })
const relay = { id: 'relay-1', title: '接力', kind: 'relay', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: null, relay: { prizeIds: ['old2'], order: 'relay', zone: null } }

const PLAN = {
  prizes: [prize('n1', '特等獎', 1, { zones: ['資深'] }), prize('n2', '二等獎', 3), prize('n3', '三等獎', 5, { maxDraw: 4 })],
  people: [person('001', '王小明', ['資深']), person('002', '李小華'), person('003', '陳大同', ['資深', '新人'])],
  roster: { hasId: true, hasDept: false, zones: ['資深', '新人'] },
}

beforeEach(() => {
  s().resetAll()
  s().applyRemote({
    people: [person('e1', '舊員工一', ['舊分區']), person('e2', '舊員工二')],
    prizes: [prize('old1', '舊頭獎', 1, { zones: ['舊分區'] }), prize('old2', '舊普獎', 10)],
    records: [], voided: [], selectedPrizeId: 'old2',
    roster: { hasId: true, hasDept: true, zones: ['舊分區'] },
    flow: { steps: [slides, lottery('s-old2', 'old2'), relay, lottery('s-old1', 'old1')], activeStepId: 's-old2', slideIndex: 0, prizesLoaded: true },
  })
})

test('獎項、名單、分區一次換上：原本的都不留', () => {
  assert.deepEqual(s().quickImport(PLAN), { ok: true })
  assert.deepEqual(s().prizes.map((p) => [p.id, p.name, p.total, p.maxDraw, p.zones]), [
    ['n1', '特等獎', 1, 1, ['資深']], ['n2', '二等獎', 3, 3, undefined], ['n3', '三等獎', 5, 4, undefined],
  ])
  assert.deepEqual(s().people, PLAN.people)
  assert.deepEqual(s().roster, { hasId: true, hasDept: false, zones: ['資深', '新人'] })
})

test('流程：原本的抽獎環節（獎項已經不在）拿掉，簡報等環節留著；新獎項排在後面，小獎先抽', () => {
  s().quickImport(PLAN)
  const flow = s().flow
  assert.deepEqual(flow.steps.map((step) => [step.kind, step.prizeId]), [
    ['slides', null], ['lottery', 'n3'], ['lottery', 'n2'], ['lottery', 'n1'], ['ending', null],
  ])
  assert.equal(flow.activeStepId, null, '原本停在舊獎項的環節：回到還沒開始')
  assert.equal(s().selectedPrizeId, 'n3', '選中流程第一個要抽的獎（最小的獎），和第一次啟動時一樣')
  assert.equal(s().batch, 3, '本輪人數照新的獎項與名單算：三等獎最多抽 4 個，但名單只有 3 人')
})

test('檔案只有名單：獎項與流程不動，名單與分區換掉', () => {
  const before = s()
  assert.deepEqual(s().quickImport({ prizes: null, people: PLAN.people, roster: PLAN.roster }), { ok: true })
  assert.equal(s().prizes, before.prizes)
  assert.equal(s().flow, before.flow)
  assert.equal(s().selectedPrizeId, 'old2')
  assert.deepEqual(s().people.map((p) => p.id), ['001', '002', '003'])
  assert.deepEqual(s().roster.zones, ['資深', '新人'])
  assert.equal(s().batch, 3, '舊普獎 10 個名額，但新名單只有 3 人')
})

test('檔案只有獎項：名單與分區不動', () => {
  const before = s()
  assert.deepEqual(s().quickImport({ prizes: PLAN.prizes, people: null, roster: null }), { ok: true })
  assert.equal(s().people, before.people)
  assert.equal(s().roster, before.roster)
  assert.deepEqual(s().prizes.map((p) => p.id), ['n1', 'n2', 'n3'])
})

test('已經有中獎記錄或作廢記錄：不匯入，資料完全不變', () => {
  const record = { id: 'r1', person: person('e1', '舊員工一'), prizeId: 'old2', prizeName: '舊普獎', gift: '禮物', round: 'a', time: '2027-01-15T12:00:00.000Z' }
  s().applyRemote({ records: [record] })
  const before = s()
  const res = s().quickImport(PLAN)
  assert.equal(res.ok, false)
  assert.match(res.reason, /中獎記錄/)
  assert.equal(s().prizes, before.prizes)
  assert.equal(s().people, before.people)

  s().applyRemote({ records: [], voided: [{ ...record, voidedAt: '2027-01-15T12:05:00.000Z' }] })
  assert.equal(s().quickImport(PLAN).ok, false)
})

test('計畫是空的或內容不對：不匯入', () => {
  assert.equal(s().quickImport({ prizes: null, people: null, roster: null }).ok, false)
  assert.equal(s().quickImport({ prizes: [], people: null, roster: null }).ok, false)
  assert.equal(s().quickImport({ prizes: null, people: [], roster: null }).ok, false)
  assert.equal(s().prizes.length, 2)
})

/* ---------------- 抽法與抽獎規則 ---------------- */

/** 抽獎結束頁固定在流程最後，新的抽獎環節排在它前面 */
const ENDING = ['ending', null, undefined]
const kinds = () => s().flow.steps.map((step) => [step.kind, step.kind === 'relay' ? step.relay.prizeIds.join('+') : step.prizeId, step.batch])

test('計畫裡寫了怎麼抽：分輪的獎項帶著每輪抽幾位，接力的獎項合成一個接力環節，順序照計畫', () => {
  const res = s().quickImport({
    ...PLAN,
    draws: [
      { kind: 'relay', title: '壓軸接力', order: 'shuffle', zone: '資深', prizeIds: ['n3'] },
      { kind: 'lottery', prizeId: 'n2', batch: 2 },
      { kind: 'lottery', prizeId: 'n1' },
    ],
  })
  assert.equal(res.ok, true)
  assert.deepEqual(kinds(), [['slides', null, undefined], ['relay', 'n3', undefined], ['lottery', 'n2', 2], ['lottery', 'n1', undefined], ENDING])
  const relayStep = s().flow.steps[1]
  assert.deepEqual([relayStep.title, relayStep.relay], ['壓軸接力', { order: 'shuffle', zone: '資深', prizeIds: ['n3'] }])
  // 選中第一個一般抽獎的獎項，本輪人數照它的每輪抽幾位
  assert.equal(s().selectedPrizeId, 'n2')
  assert.equal(s().batch, 2)
})

test('計畫漏掉的獎項補成一般抽獎；計畫裡不存在或重複的獎項不理會', () => {
  s().quickImport({
    ...PLAN,
    draws: [
      { kind: 'lottery', prizeId: 'n2' },
      { kind: 'lottery', prizeId: 'n2' },
      { kind: 'lottery', prizeId: '不存在' },
      { kind: 'relay', title: '', order: '亂填', zone: null, prizeIds: ['不存在'] },
      null,
    ],
  })
  assert.deepEqual(kinds(), [['slides', null, undefined], ['lottery', 'n3', undefined], ['lottery', 'n1', undefined], ['lottery', 'n2', undefined], ENDING])
})

test('一輪要抽的人比「每輪人數上限」多：上限跟著調高，本輪人數才會是整批；原本比較高就不動', () => {
  const crowd = Array.from({ length: 1200 }, (_, i) => person(String(i).padStart(4, '0'), `員工${i}`))
  const big = { prizes: [prize('big', '普獎', 1000)], people: crowd, roster: { hasId: true, hasDept: true, zones: [] }, draws: [{ kind: 'lottery', prizeId: 'big' }], batchMax: 1000 }
  assert.equal(s().draw.batchMax, 30)
  s().quickImport(big)
  assert.equal(s().draw.batchMax, 1000)
  assert.equal(s().batch, 1000)
  s().updateDraw({ batchMax: 1500 })
  s().quickImport({ ...big, batchMax: 50 })
  assert.equal(s().draw.batchMax, 1500)
  // 不合理的數字不採用；最多到兩千
  s().updateDraw({ batchMax: 30 })
  s().quickImport({ ...big, batchMax: 999999 })
  assert.equal(s().draw.batchMax, 2000)
  s().updateDraw({ batchMax: 30 })
  s().quickImport({ ...big, batchMax: '很多' })
  assert.equal(s().draw.batchMax, 30)
})

test('檔案裡的抽獎規則：每人最多中獎次數、得主名單排序照檔案改；沒寫或不合理的維持原樣', () => {
  s().quickImport({ ...PLAN, settings: { maxWinsPerPerson: 3, winnerSort: 'id' } })
  assert.deepEqual([s().draw.maxWinsPerPerson, s().draw.winnerSort], [3, 'id'])
  s().quickImport({ ...PLAN, settings: { maxWinsPerPerson: 99, winnerSort: '身高' } })
  assert.deepEqual([s().draw.maxWinsPerPerson, s().draw.winnerSort], [3, 'id'])
  s().quickImport({ ...PLAN, settings: null })
  assert.deepEqual([s().draw.maxWinsPerPerson, s().draw.winnerSort], [3, 'id'])
})

test('只匯入名單時，計畫裡的每輪上限不套用（沒有換獎項）', () => {
  s().quickImport({ prizes: null, people: PLAN.people, roster: PLAN.roster, batchMax: 500 })
  assert.equal(s().draw.batchMax, 30)
})

test('每種獎品分開抽：多種獎品的獎項帶著這個抽法，本輪人數是第一種獎品的份數；只有一種獎品的獎項不套用', () => {
  const multi = prize('m1', '加碼獎', 5, { giftItems: [{ id: 'g1', name: '禮券', qty: 3 }, { id: 'g2', name: '保溫杯', qty: 2 }] })
  const people = Array.from({ length: 8 }, (_, i) => person(`p${i}`, `員工${i}`))
  const res = s().quickImport({
    prizes: [prize('n1', '頭獎', 1), multi], people, roster: { hasId: true, hasDept: true, zones: [] },
    draws: [{ kind: 'lottery', prizeId: 'm1', eachGift: true }, { kind: 'lottery', prizeId: 'n1', eachGift: true }],
  })
  assert.equal(res.ok, true)
  assert.deepEqual(s().flow.steps.filter((step) => step.kind === 'lottery').map((step) => [step.prizeId, step.eachGift]), [['m1', true], ['n1', undefined]])
  assert.equal(s().selectedPrizeId, 'm1')
  assert.equal(s().batch, 3, '第一輪抽禮券 3 份')
})

test('流程裡已經有抽獎結束頁（改過標題）：留著，新的抽獎環節排在它前面', () => {
  const ending = { ...slides, id: 'ending', kind: 'ending', title: '感謝大家', slideAssetIds: [] }
  s().applyRemote({ flow: { steps: [slides, lottery('s-old2', 'old2'), ending], activeStepId: null, slideIndex: 0, prizesLoaded: true, endingLoaded: true } })
  s().quickImport(PLAN)
  assert.deepEqual(s().flow.steps.map((step) => [step.kind, step.title || step.prizeId]), [
    ['slides', '開場簡報'], ['lottery', 'n3'], ['lottery', 'n2'], ['lottery', 'n1'], ['ending', '感謝大家'],
  ])
})
