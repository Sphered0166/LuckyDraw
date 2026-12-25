/**
 * 備份檔：匯入會取代全部資料，所以先檢查內容——隨便一個 JSON 不能被當成備份匯進來。
 * 備份不含上傳的圖片、音樂、影片與簡報，要能列出備份裡用到哪些，換電腦後才知道缺了什麼。
 * 匯出的中獎名單，輪次要是看得懂的「第 N 輪」，不是內部的編號。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { MAX_BACKUP_ASSETS, backupAssetIds, checkBackup } from '../src/lib/backup.ts'
import { recordsToCsv } from '../src/lib/csv.ts'

const person = (n) => ({ id: `E${n}`, name: `員工${n}`, dept: '部' })
const prize = (id, name = id) => ({ id, name, gift: '禮物', total: 3, maxDraw: 3 })
const win = (id, n, round, extra = {}) => ({ id, person: person(n), prizeId: 'a', prizeName: '頭獎', gift: '禮物', round, time: `2026-01-01T12:0${n}:00.000Z`, ...extra })
const backup = (extra = {}) => ({ people: [person(1), person(2)], prizes: [prize('a')], records: [win('r1', 1, 'u1')], ...extra })

test('備份檔內容正確：可以匯入，並回報裡面有多少資料', () => {
  const res = checkBackup(backup({ voided: [win('r2', 2, 'u2')] }))
  assert.equal(res.ok, true)
  assert.deepEqual(res.summary, { people: 2, prizes: 1, records: 1, voided: 1 })
  // 舊版備份沒有作廢清單，名單可以是空的
  assert.deepEqual(checkBackup({ people: [], prizes: [prize('a')], records: [] }).summary, { people: 0, prizes: 1, records: 0, voided: 0 })
})

test('不是備份檔的 JSON：擋下並說明', () => {
  for (const bad of [null, 1, 'abc', [], [backup()], {}, { name: 'package', version: '1.0.0' }, { people: [person(1)] }, { prizes: [prize('a')] }]) {
    const res = checkBackup(bad)
    assert.equal(res.ok, false, JSON.stringify(bad))
    assert.match(res.reason, /不是.*備份/)
  }
})

test('備份檔內容不完整或格式不對：擋下並指出是哪一部分', () => {
  const cases = [
    [backup({ prizes: [] }), /獎項/],
    [backup({ people: [person(1), { name: '沒有編號' }] }), /名單第 2 筆/],
    [backup({ people: ['王小明'] }), /名單第 1 筆/],
    [backup({ prizes: [{ id: 'a' }] }), /獎項第 1 筆/],
    [backup({ prizes: [{ ...prize('a'), total: '很多' }] }), /獎項第 1 筆/],
    [backup({ records: [{ id: 'r1', prizeId: 'a' }] }), /中獎記錄第 1 筆/],
    [backup({ records: '沒有' }), /中獎記錄/],
    [backup({ voided: [win('r2', 2, 'u2'), { id: 'x' }] }), /作廢.*第 2 筆/],
  ]
  for (const [data, pattern] of cases) {
    const res = checkBackup(data)
    assert.equal(res.ok, false, JSON.stringify(data))
    assert.match(res.reason, pattern)
  }
})

test('備份裡用到的圖片、音樂、影片與簡報：全部列出來，不重複', () => {
  const data = backup({
    audio: { bgmAssetId: 'music.mp3' },
    background: { imageAssetId: 'bg.png' },
    prizes: [{ ...prize('a'), effect: { introAssetId: 'intro.mp4', bgAssetId: null } }, { ...prize('b'), effect: { introAssetId: 'intro.mp4', bgAssetId: 'loop.mp4' } }],
    flow: {
      steps: [{ id: 's1', kind: 'slides', slideAssetIds: ['p1.png', 'p2.png'], sourcePages: [{ assetId: 'p1.png' }, { assetId: 'p3.png' }], pptxAssetId: 'deck.pptx' }],
      decks: [{ id: 'd', pptxAssetId: 'deck.pptx', pages: [{ assetId: 'p1.png' }] }],
    },
  })
  assert.deepEqual(backupAssetIds(data).sort(), ['bg.png', 'deck.pptx', 'intro.mp4', 'loop.mp4', 'music.mp3', 'p1.png', 'p2.png', 'p3.png'])
  assert.deepEqual(backupAssetIds(backup()), [])
  assert.deepEqual(backupAssetIds(backup({ audio: { bgmAssetId: '' }, background: { imageAssetId: 42 } })), [], '空的或不是文字的不算')
})

/** 每一列的「輪次」欄（姓名、部門、工號、獎項、獎品之後的第 6 欄） */
const rounds = (csv) => csv.replace(/^\uFEFF/, '').split('\r\n').slice(1).map((line) => line.split(',')[5].replaceAll('"', ''))

test('匯出中獎名單：輪次是「第 N 輪」，同一輪的人相同；不是內部編號', () => {
  const records = [win('r1', 1, 'uuid-aaa'), win('r2', 2, 'uuid-aaa'), win('r3', 3, 'uuid-bbb')]
  const csv = recordsToCsv(records, { hasId: true, hasDept: true })
  assert.ok(!csv.includes('uuid-'), '不輸出內部編號')
  assert.deepEqual(rounds(csv), ['第 1 輪', '第 1 輪', '第 2 輪'])
})

test('匯出中獎名單：作廢的那一輪保留原本的輪次；接力抽獎寫第幾位', () => {
  const records = [win('r1', 1, 'u1'), win('r4', 4, 'u3'), win('k1', 5, 't1', { relayId: 'R', relayTitle: '加碼' }), win('k3', 7, 't3', { relayId: 'R', relayTitle: '加碼' })]
  const voided = [win('r2', 2, 'u2'), win('k2', 6, 't2', { relayId: 'R', relayTitle: '加碼' })]
  const csv = recordsToCsv(records, { hasId: true, hasDept: true }, voided)
  assert.deepEqual(rounds(csv), ['第 1 輪', '第 3 輪', '接力第 1 位', '接力第 3 位', '第 2 輪', '接力第 2 位'])
})


test('備份檔裡會顯示在畫面上的欄位必須是文字：格式不對的擋下，免得匯入後畫面打不開', () => {
  const cases = [
    [backup({ prizes: [{ id: 'a', name: '頭獎', total: 1 }] }), /獎項第 1 筆/, '沒有獎品說明'],
    [backup({ prizes: [{ ...prize('a'), gift: {} }] }), /獎項第 1 筆/],
    [backup({ prizes: [{ ...prize('a'), maxDraw: '3' }] }), /獎項第 1 筆/],
    [backup({ people: [{ ...person(1), dept: { name: '部' } }] }), /名單第 1 筆/],
    [backup({ people: [{ ...person(1), zones: '資深' }] }), /名單第 1 筆/],
    [backup({ records: [{ ...win('r1', 1, 'u1'), gift: ['禮物'] }] }), /中獎記錄第 1 筆/],
    [backup({ records: [{ ...win('r1', 1, 'u1'), prizeName: 5 }] }), /中獎記錄第 1 筆/],
    [backup({ copy: { title: { text: '標題' } } }), /文案/],
    [backup({ copy: '標題' }), /文案/],
  ]
  for (const [data, pattern, why] of cases) {
    const res = checkBackup(data)
    assert.equal(res.ok, false, why ?? JSON.stringify(data))
    assert.match(res.reason, pattern)
  }
})

test('手動改過的資料檔：編號是數字、沒有部門、獎項沒有最大抽出量，都還是可以匯入', () => {
  const res = checkBackup({
    people: [{ id: 1001, name: '王大明' }, { id: 'A2', name: '李小華', dept: '', zones: ['資深'] }],
    prizes: [{ id: 'a', name: '頭獎', gift: '電視', total: 1 }],
    records: [{ id: 'r1', person: { id: 1001, name: '王大明' }, prizeId: 'a', prizeName: '頭獎', gift: '電視', round: 'u1', time: 0 }],
    copy: { title: '年會', subtitle: '' },
  })
  assert.equal(res.ok, true, res.reason)
})

test('備份裡的檔案編號：只收格式正確的，數量有上限，巢狀再深也不會出錯', () => {
  const odd = backup({ audio: { bgmAssetId: '../people.json' }, background: { imageAssetId: 'a b.png' }, flow: { steps: [{ slideAssetIds: ['ok-1.png', '\ud800', 'ok_2.PNG'] }] } })
  assert.deepEqual(backupAssetIds(odd), ['ok-1.png', 'ok_2.PNG'])

  const many = backup({ flow: { steps: [{ slideAssetIds: Array.from({ length: 5000 }, (_, i) => `p${i}.png`) }] } })
  assert.equal(backupAssetIds(many).length, MAX_BACKUP_ASSETS)

  let deep = { bgmAssetId: 'deep.mp3' }
  for (let i = 0; i < 20000; i++) deep = { inner: deep }
  assert.deepEqual(backupAssetIds(deep), ['deep.mp3'])
})

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)

test('匯入沒有中獎記錄的備份：目前的中獎記錄要清掉，不能留著', () => {
  const s = () => useStore.getState()
  s().resetAll()
  s().applyRemote({ people: [person(1)], prizes: [prize('a')], records: [win('r1', 1, 'u1')], voided: [win('r2', 2, 'u2')] })
  const checked = checkBackup({ people: [person(3)], prizes: [prize('b')] })
  assert.equal(checked.ok, true)
  s().importBackup(checked.data)
  assert.deepEqual([s().people.map((p) => p.id), s().prizes.map((p) => p.id), s().records, s().voided], [['E3'], ['b'], [], []])
})


test('場次名稱、檔名、環節標題等也會顯示在畫面上：格式不對的一樣擋下', () => {
  const cases = [
    [backup({ records: [win('r1', 1, 'u1', { relayId: 'R', relayTitle: {} })] }), /中獎記錄第 1 筆/],
    [backup({ voided: [win('r2', 2, 'u2', { relayTitle: ['加碼'] })] }), /作廢記錄第 1 筆/],
    [backup({ prizes: [{ ...prize('a'), giftItems: [{ id: 'g', name: {}, qty: 1 }] }] }), /獎項第 1 筆/],
    [backup({ prizes: [{ ...prize('a'), zones: '資深' }] }), /獎項第 1 筆/],
    [backup({ prizes: [{ ...prize('a'), effect: { introName: {} } }] }), /獎項第 1 筆/],
    [backup({ audio: { bgmName: {} } }), /音樂/],
    [backup({ audio: '大聲' }), /音樂/],
    [backup({ background: { imageName: [] } }), /背景/],
    [backup({ draw: [] }), /抽獎規則/],
    [backup({ roster: { zones: [{ name: '資深' }] } }), /名單設定/],
    [backup({ flow: { steps: [{ id: 's1', kind: 'lottery', title: {} }] } }), /流程/],
    [backup({ flow: { steps: '沒有' } }), /流程/],
    [backup({ flow: { steps: [], decks: [{ id: 'd', name: 7 }] } }), /流程/],
  ]
  for (const [data, pattern] of cases) {
    const res = checkBackup(data)
    assert.equal(res.ok, false, JSON.stringify(data))
    assert.match(res.reason, pattern)
  }
})

test('程式自己匯出的備份一定通過檢查（含流程、接力記錄、多種獎品與影片設定）', () => {
  const s = () => useStore.getState()
  s().resetAll()
  const exported = JSON.parse(JSON.stringify(s().exportData()))
  assert.equal(checkBackup(exported).ok, true, checkBackup(exported).reason)

  const full = {
    ...exported,
    prizes: [
      { ...prize('a'), zones: ['資深', ''], giftItems: [{ id: 'g1', name: '耳機', qty: 2 }, { id: 'g2', name: '音箱', qty: 1 }], effect: { videoEnabled: true, introMode: 'custom', bgMode: 'none', theme: 'gold', introAssetId: 'intro.mp4', introName: '片頭.mp4', bgAssetId: null, bgName: '', muted: true } },
    ],
    records: [win('k1', 1, 't1', { relayId: 'R', relayTitle: '加碼', giftId: 'g1' })],
    voided: [{ ...win('k2', 2, 't2', { relayId: 'R', relayTitle: '加碼' }), voidedAt: '2026-01-01T13:00:00.000Z', personRemoved: true }],
    audio: { ...exported.audio, bgmAssetId: 'music.mp3', bgmName: '開場.mp3 · 3.2 MB' },
    background: { ...exported.background, imageAssetId: null, imageName: '' },
    roster: { hasId: true, hasDept: false, zones: ['資深', '主管'] },
    flow: {
      steps: [
        { id: 's1', title: '開場', kind: 'slides', slideAssetIds: ['p1.png'], sourcePages: [{ assetId: 'p1.png', pptxAssetId: 'deck.pptx', pptxPage: 1 }], pptxAssetId: 'deck.pptx', prizeId: null },
        { id: 's2', title: '', kind: 'relay', slideAssetIds: [], prizeId: null, relay: { order: 'list', zone: null, prizeIds: ['a'] } },
      ],
      activeStepId: null, slideIndex: 0, prizesLoaded: true,
      decks: [{ id: 'd', name: '年會.pptx', pptxAssetId: 'deck.pptx', pages: [{ assetId: 'p1.png', pptxAssetId: 'deck.pptx', pptxPage: 1 }] }],
    },
  }
  assert.equal(checkBackup(full).ok, true, checkBackup(full).reason)
})
