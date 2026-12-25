/**
 * 預設資料
 * 首次執行時用來生成 data/*.json，之後使用者改了檔案就不再覆蓋。
 */

export function defaultPeople() {
  // 只是格式示例，正式使用請替換成真實名單（可直接編輯 data/people.json）
  const rows = [
    ['陳子涵', '市場部', '0001'],
    ['林子涵', '研發部', '0002'],
    ['王子涵', '行政部', '0003'],
    ['李子涵', '營運部', '0004'],
    ['張子涵', '銷售部', '0005'],
    ['劉嘉怡', '市場部', '0006'],
    ['黃宇軒', '研發部', '0007'],
    ['吳雨桐', '行政部', '0008'],
    ['周浩然', '營運部', '0009'],
    ['徐思遠', '銷售部', '0010'],
    ['孫欣悅', '市場部', '0011'],
    ['胡一諾', '研發部', '0012'],
  ]
  return rows.map(([name, dept, id]) => ({ id, name, dept }))
}

export function defaultPrizes() {
  // maxDraw = 最大抽出量，預設與 total（獎品數量）一致
  return [
    { id: 'p1', name: '特等獎', gift: '年度驚喜大獎', total: 1, maxDraw: 1 },
    { id: 'p2', name: '一等獎', gift: '高階平板電腦', total: 3, maxDraw: 3 },
    { id: 'p3', name: '二等獎', gift: '無線降噪耳機', total: 10, maxDraw: 10 },
    { id: 'p4', name: '三等獎', gift: '新年心意禮盒', total: 30, maxDraw: 30 },
  ]
}

export function defaultSettings() {
  return {
    copy: {
      kicker: 'ANNUAL CELEBRATION',
      year: '2026',
      title: '星耀之夜 · 好事發生',
      subtitle: '每一份同行，都值得一份幸運',
      arenaBottom: '✦ GOOD LUCK TO EVERYONE ✦',
      footerNote: '讓幸運發生，讓美好被記住。',
      footerBrand: 'LUCKY NIGHT / 2026',
    },
    audio: {
      bgmEnabled: false,
      bgmVolume: 0.45,
      bgmLoop: true,
      bgmAssetId: null,
      bgmName: '',
      bgmAutoplay: true,
      sfxEnabled: true,
      sfxVolume: 0.7,
      rollSfx: 'tick',
      winSfx: 'fanfare',
    },
    background: {
      presetId: 'violet',
      imageAssetId: null,
      imageName: '',
      imageOpacity: 100,
      imageBlur: 0,
      dim: 0,
      spotlight: true,
    },
    draw: {
      // batchDefault 已廢棄：大螢幕的「本輪抽取」現在取目前獎項的可用名額
      batchMax: 30,
      rollInterval: 90,
      autoStopSeconds: 0,
      maxWinsPerPerson: 1,
      deptCoverage: true,
      revealDelay: 90,
      confetti: true,
      soundOnDraw: true,
    },
    selectedPrizeId: 'p4',
    batch: 30,
    flow: { steps: [], activeStepId: null, slideIndex: 0 },
    // 這次名單有沒有工號、部門欄，以及事先設定的分區
    roster: { hasId: true, hasDept: true, zones: [] },
  }
}

export function defaultRecords() {
  return []
}

/** 作廢的中獎記錄 */
export function defaultVoided() {
  return []
}
