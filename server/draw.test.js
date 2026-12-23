import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MERGED_SMALL_DEPT_KEY,
  MERGED_SMALL_DEPT_LABEL,
  adaptiveBoostMultiplier,
  boostGroupCountOf,
  isBoostEligiblePrize,
  isUniqueDeptPrize,
  partitionMergedDeptGroups,
  smallDeptThresholdOf,
  analyzeDeptDrawStrategy,
  sampleWithDeptCoverage,
} from '../src/lib/draw.ts'

function makeRoster(spec) {
  const people = []
  let idx = 1
  for (const [dept, count] of Object.entries(spec)) {
    for (let i = 0; i < count; i++) {
      people.push({ id: `p${idx}`, name: `員工${idx}`, dept })
      idx++
    }
  }
  return people
}

function makeRecord(person, prizeId = 'p6') {
  return {
    id: `r_${person.id}`,
    person,
    prizeId,
    prizeName: '六等獎',
    gift: '禮盒',
    round: 'rd1',
    time: new Date().toISOString(),
  }
}

test('人數少於 5 人的小部門自動合併為 1 個聯合保底組，10 名額覆蓋 9 組', () => {
  const people = makeRoster({
    總裝科: 83,
    倉儲科: 63,
    質控科: 59,
    總務科: 40,
    研發科: 34,
    外貿科: 16,
    配套科: 13,
    財務科: 11,
    人力資源科: 4,
    PMC科: 3,
    內貿科: 3,
    總經辦: 2,
    生產部: 1,
  })

  const part = partitionMergedDeptGroups(people)
  assert.equal(part.rawDeptCount, 13)
  assert.equal(part.groups.size, 9)
  assert.equal(part.smallDeptNames.size, 5)
  assert.equal(part.mergedSmallCount, 13)

  // 六等獎第一輪抽 10 人（10 >= 9），每個獨立部門及小部門聯合組均必中至少 1 人
  for (let trial = 0; trial < 30; trial++) {
    const winners = sampleWithDeptCoverage(people, 10, true, { allPeople: people })
    assert.equal(winners.length, 10)
    const hitGroups = new Set(
      winners.map((w) => (part.smallDeptNames.has(w.dept) ? MERGED_SMALL_DEPT_KEY : w.dept)),
    )
    assert.equal(hitGroups.size, 9)
  }
})

test('全公司所有小部門合計仍不足 5 人時不強佔獨立保底席位', () => {
  const people = makeRoster({
    研發部: 10,
    市場部: 10,
    營運部: 10,
    總經辦: 2, // 僅此一個 <5 部門，總計 2 < 5
  })
  const part = partitionMergedDeptGroups(people)
  assert.equal(part.groups.size, 3)
  assert.equal(part.groups.has(MERGED_SMALL_DEPT_KEY), false)
  assert.equal(part.allActiveGroups.has(MERGED_SMALL_DEPT_KEY), true)
})

test('特等獎不提權，僅一至四等獎進入少中獎部門提權範圍；二至四等獎不重複部門', () => {
  const prizes = [
    { id: 'p1', name: '特等獎' },
    { id: 'p2', name: '一等獎' },
    { id: 'p3', name: '二等獎' },
    { id: 'p4', name: '三等獎' },
    { id: 'p5', name: '四等獎' },
    { id: 'p6', name: '五等獎' },
    { id: 'p7', name: '六等獎（第二輪）' },
    { id: 'p8', name: '六等獎（第一輪）' },
  ]
  assert.equal(isBoostEligiblePrize(prizes, 'p1'), false)
  assert.equal(isBoostEligiblePrize(prizes, 'p2'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p3'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p4'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p5'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p6'), false)
  assert.equal(isBoostEligiblePrize(prizes, 'p7'), false)
  assert.equal(isBoostEligiblePrize(prizes, 'p8'), false)

  assert.equal(isUniqueDeptPrize(prizes, 'p1'), false)
  assert.equal(isUniqueDeptPrize(prizes, 'p2'), false)
  assert.equal(isUniqueDeptPrize(prizes, 'p3'), true)
  assert.equal(isUniqueDeptPrize(prizes, 'p4'), true)
  assert.equal(isUniqueDeptPrize(prizes, 'p5'), true)
  assert.equal(isUniqueDeptPrize(prizes, 'p6'), false)

  // 即使後台把獎項按從低到高順序錄入（六等獎排在最前），五/六等獎也不會被誤判為提權或不重複部門獎項
  const reversed = [...prizes].reverse()
  assert.equal(isBoostEligiblePrize(reversed, 'p8'), false)
  assert.equal(isBoostEligiblePrize(reversed, 'p7'), false)
  assert.equal(isBoostEligiblePrize(reversed, 'p6'), false)
  assert.equal(isBoostEligiblePrize(reversed, 'p5'), true)
  assert.equal(isBoostEligiblePrize(reversed, 'p2'), true)
  assert.equal(isBoostEligiblePrize(reversed, 'p1'), false)
  assert.equal(isUniqueDeptPrize(reversed, 'p8'), false)
  assert.equal(isUniqueDeptPrize(reversed, 'p6'), false)
  assert.equal(isUniqueDeptPrize(reversed, 'p5'), true)
  assert.equal(isUniqueDeptPrize(reversed, 'p2'), false)
})

test('二至四等獎啟用 uniqueDept 時單輪及同獎項分批抽取均不重複部門，部門不足時備援放寬', () => {
  const people = makeRoster({
    總裝科: 40,
    倉儲科: 30,
    質控科: 30,
    總務科: 20,
    研發科: 20,
    外貿科: 10,
    配套科: 10,
    財務科: 10,
    PMC科: 3,
    內貿科: 3,
  })
  const records = [
    makeRecord(people.find((p) => p.dept === '總裝科'), 'p6'),
    makeRecord(people.find((p) => p.dept === '倉儲科'), 'p6'),
    makeRecord(people.find((p) => p.dept === '質控科'), 'p6'),
  ]

  // 連續 60 次抽取四等獎（5人）與二等獎（2人），均嚴禁出現重複部門
  for (let t = 0; t < 60; t++) {
    const w4 = sampleWithDeptCoverage(people, 5, true, {
      allPeople: people,
      records,
      isBoostPrize: true,
      uniqueDept: true,
      prizeId: 'p5',
    })
    assert.equal(w4.length, 5)
    assert.equal(new Set(w4.map((w) => w.dept)).size, 5)

    const w2 = sampleWithDeptCoverage(people, 2, true, {
      allPeople: people,
      records: [],
      isBoostPrize: true,
      uniqueDept: true,
      prizeId: 'p3',
    })
    assert.equal(w2.length, 2)
    assert.equal(new Set(w2.map((w) => w.dept)).size, 2)
  }

  // 分批抽同一獎項（p5 已有總裝科中獎）時，第二批避開總裝科
  const splitRecords = [makeRecord(people.find((p) => p.dept === '總裝科'), 'p5')]
  for (let t = 0; t < 30; t++) {
    const batch2 = sampleWithDeptCoverage(people, 3, true, {
      allPeople: people,
      records: splitRecords,
      isBoostPrize: true,
      uniqueDept: true,
      prizeId: 'p5',
    })
    assert.equal(batch2.some((w) => w.dept === '總裝科'), false)
    assert.equal(new Set(batch2.map((w) => w.dept)).size, 3)
  }

  // 候選池僅剩 2 個部門卻抽 4 人時，先各抽 1 人再自動放寬備援湊滿 4 人
  const tinyPool = makeRoster({ 甲部: 3, 乙部: 3 })
  const fallback = sampleWithDeptCoverage(tinyPool, 4, true, {
    allPeople: tinyPool,
    records: [],
    isBoostPrize: true,
    uniqueDept: true,
    prizeId: 'p5',
  })
  assert.equal(fallback.length, 4)
  assert.equal(new Set(fallback.map((w) => w.dept)).size, 2)
})

test('平滑反比自適應提權：人數越少倍率越高（封頂 3.0×），大部門保持 1.0× 中性不降權', () => {
  const avg = 32.4
  assert.equal(adaptiveBoostMultiplier(6, avg), 3.0)
  assert.equal(adaptiveBoostMultiplier(8, avg), 2.85)
  assert.equal(adaptiveBoostMultiplier(10, avg), 2.41)
  assert.equal(adaptiveBoostMultiplier(16, avg), 1.7)
  assert.equal(adaptiveBoostMultiplier(32.4, avg), 1.0)
  assert.equal(adaptiveBoostMultiplier(37, avg), 1.0)
  assert.equal(adaptiveBoostMultiplier(78, avg), 1.0)
})

test('規模自適應合併閾值與提權組數：人數等比放大保持分組口徑一致，部門增多自動擴大提權面', () => {
  // 基準 332 人等比 ×3 放大到 996 人，原 1~4 人小部門變為 3~12 人，閾值同步從 5 升至 15，仍穩定合併為 9 組
  const scaledPeople = makeRoster({
    總裝科: 249,
    倉儲科: 189,
    質控科: 177,
    總務科: 120,
    研發科: 102,
    外貿科: 48,
    配套科: 39,
    財務科: 33,
    人力資源科: 12,
    PMC科: 9,
    內貿科: 9,
    總經辦: 6,
    生產部: 3,
  })
  assert.equal(smallDeptThresholdOf(scaledPeople), 15)
  const part = partitionMergedDeptGroups(scaledPeople)
  assert.equal(part.smallDeptThreshold, 15)
  assert.equal(part.groups.size, 9)
  assert.equal(part.smallDeptNames.size, 5)
  assert.equal(part.mergedSmallCount, 39)

  // 僅存在 1 個低於自適應閾值但人數 ≥ 5 的部門時，保留其獨立部門名而不改稱為“小部門聯合組”
  const loneMediumSmall = makeRoster({ 大A: 200, 大B: 200, 大C: 200, 獨立小科: 12 })
  const lonePart = partitionMergedDeptGroups(loneMediumSmall)
  assert.equal(lonePart.smallDeptNames.size, 0)
  assert.equal(lonePart.groups.has('獨立小科'), true)

  // 活躍分組增多時，提權組數在 4 ~ 10 之間按約 35% 擴充
  assert.equal(boostGroupCountOf(9), 4)
  assert.equal(boostGroupCountOf(12), 4)
  assert.equal(boostGroupCountOf(20), 7)
  assert.equal(boostGroupCountOf(30), 10)
  assert.equal(boostGroupCountOf(40), 10)
})

test('均衡型公司少中獎組全部大於等於均值時保持 1.0× 不反向降權並平滑退回 random', () => {
  const people = makeRoster({
    研發一部: 110,
    研發二部: 108,
    產品部: 105,
    營運一部: 102,
    營運二部: 100,
    市場部: 98,
    銷售一部: 96,
    銷售二部: 95,
    客服部: 94,
    職能部: 92,
  })
  // 構造歷史記錄：前 4 個略大的部門（102~110 人，均 >= 組均 100）中獎最少（0 次），其餘 6 組各中 2 次
  const records = []
  for (const d of ['營運二部', '市場部', '銷售一部', '銷售二部', '客服部', '職能部']) {
    const p = people.find((x) => x.dept === d)
    records.push(makeRecord(p), makeRecord(p))
  }
  const info = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records,
    effective: 3,
    enabled: true,
    isBoostPrize: true,
    uniqueDept: true,
  })
  assert.equal(info.mode, 'random')
  assert.equal(info.boostedGroups.length, 0)
  assert.equal(info.uniqueDept, true)
})

test('一至四等獎按合併分組統計累計中獎最少的組，並按平滑反比自適應提權', () => {
  // 模擬真實大小部門差異：5 個大部門（各 50 人）+ 4 個小中分組（各 10 人）
  // 池總人數 = 290，平均每組 = 32.22 人；小中組（10人）平滑反比倍率 = (32.22/10)^0.75 ≈ 2.41×
  const people = makeRoster({
    大A部: 50,
    大B部: 50,
    大C部: 50,
    大D部: 50,
    大E部: 50,
    財務科: 10,
    配套科: 10,
    外貿科: 10,
    小科1: 4,
    小科2: 3,
    小科3: 3,
  })

  // 構造歷史中獎記錄：大 A~E 部各中過 5 次，4 個小中組各僅中過 1 次（最少 4 組）
  const records = []
  for (const d of ['大A部', '大B部', '大C部', '大D部', '大E部']) {
    const sampleP = people.find((p) => p.dept === d)
    for (let i = 0; i < 5; i++) records.push(makeRecord(sampleP))
  }
  for (const d of ['財務科', '配套科', '外貿科', '小科1']) {
    const sampleP = people.find((p) => p.dept === d)
    records.push(makeRecord(sampleP))
  }

  const info = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records,
    effective: 1,
    enabled: true,
    isBoostPrize: true,
  })
  assert.equal(info.mode, 'top4-boost')
  assert.deepEqual(
    [...info.boostedGroupLabels].sort(),
    ['財務科', '配套科', '外貿科', MERGED_SMALL_DEPT_LABEL].sort(),
  )
  for (const g of info.boostedGroups) {
    assert.ok(g.multiplier > 2.35 && g.multiplier < 2.48, `expected ~2.41x, got ${g.multiplier}`)
  }

  // 特等獎或五/六等獎（isBoostPrize: false）不觸發提權
  const nonBoost = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records,
    effective: 1,
    enabled: true,
    isBoostPrize: false,
  })
  assert.equal(nonBoost.mode, 'random')

  // 4000 次單抽統計：4 個小中組總權重 ≈ 4 * 10 * 2.41 = 96.4，5 個大部門總權重 = 250
  // 理論提權組命中佔比 ≈ 96.4 / 346.4 ≈ 27.8%（純隨機僅 40 / 290 ≈ 13.8%）
  const boostedRaw = new Set(['財務科', '配套科', '外貿科', '小科1', '小科2', '小科3'])
  let boostedHits = 0
  const trials = 4000
  for (let i = 0; i < trials; i++) {
    const [w] = sampleWithDeptCoverage(people, 1, true, {
      allPeople: people,
      records,
      isBoostPrize: true,
    })
    if (boostedRaw.has(w.dept)) boostedHits++
  }
  const ratio = boostedHits / trials
  assert.ok(ratio > 0.23 && ratio < 0.33, `expected adaptive boosted hit ratio near 0.278, got ${ratio}`)
})

test('無歷史中獎記錄時一至四等獎退回純隨機不強行提權', () => {
  const people = makeRoster({ A部: 10, B部: 10, C部: 10, D部: 10, E部: 10 })
  const info = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records: [],
    effective: 1,
    enabled: true,
    isBoostPrize: true,
  })
  assert.equal(info.mode, 'random')
})
