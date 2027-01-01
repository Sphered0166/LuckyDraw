/** 全站資料模型 —— 大螢幕與管理端共用同一份 store */

export type Person = {
  id: string
  name: string
  dept: string
  /** 名單分區，例如「資深」「主管」；一人可屬於多個，沒有代表未分區 */
  zones?: string[]
}

/** 大螢幕與名單上展示的得主；gift 只有「多種獎品」的獎項才會帶 */
export type Winner = Person & { gift?: string }

/** 「多種獎品」獎項底下的一項獎品 */
export type GiftItem = { id: string; name: string; qty: number }

export type PrizeEffectTheme = 'gold' | 'crimson'
export type PrizeVideoMode = 'builtin' | 'custom' | 'none'

/** 獎項專屬影片特效配置（老資料缺失時自動按獎項名推導預設配置） */
export type PrizeEffectConfig = {
  /** 是否開啟專屬影片特效（一等獎/特等獎預設開啟，其它獎項預設關閉） */
  videoEnabled: boolean
  /** 開獎前導片頭影片：builtin（內建）/ custom（自訂上傳）/ none（關閉） */
  introMode: PrizeVideoMode
  /** 滾動與揭曉循環動態影片背景：builtin（內建）/ custom（自訂上傳）/ none（關閉） */
  bgMode: PrizeVideoMode
  /** 內建影片配色主題：gold（璀璨金色）/ crimson（盛典中國紅） */
  theme: PrizeEffectTheme
  /** 自訂開獎片頭影片資源 ID */
  introAssetId: string | null
  introName: string
  /** 自訂動態背景影片資源 ID */
  bgAssetId: string | null
  bgName: string
  /** 播放影片時是否靜音（預設靜音，避免與現場背景音樂衝突） */
  muted: boolean
}

export type Prize = {
  id: string
  name: string
  gift: string
  /** 獎品總數 */
  total: number
  /**
   * 本輪活動的最大抽出量（硬上限），預設與 total 一致。
   * 調小於 total 表示「準備了這麼多獎品，但今晚只抽這麼多」。
   * 舊資料可能沒有這個欄位，讀取時統一走 normalizePrizes() 補齊。
   */
  maxDraw: number
  /**
   * 多種獎品清單（可選）。有內容時一輪可同時抽出多種獎品，每位得主對應一份，
   * total / maxDraw 由各項數量加總而來；沒有這個欄位就是一般獎項（全部同一種獎品）。
   */
  giftItems?: GiftItem[]
  /** 只開放給這些名單分區參加（空字串代表未分區的人）；沒有這個欄位就是不分區，所有人都能抽 */
  zones?: string[]
  /** 獎項專屬影片特效配置（可選，預設時由 prizeEffectOf() 推導預設值） */
  effect?: PrizeEffectConfig
}

/**
 * 環節裡的一頁投影片。
 *
 * 關鍵在 `pptxPage`：原生放映（PowerPoint 自己播）時，我們只能按「原始 deck 的第幾頁」
 * 去 goto，所以必須記住這一頁是從哪份 PPTX 的第幾頁來的。
 * 圖片匯入沒有原始 deck，兩個欄位都是 null。
 */
export type FlowSlidePage = {
  assetId: string
  /** 來源 PPTX 資源；圖片匯入時為 null */
  pptxAssetId: string | null
  /** 在來源 PPTX 中的頁碼，從 1 開始；圖片匯入時為 null */
  pptxPage: number | null
}

/** 匯入過的 PPTX 素材。多個環節可以各取其中幾頁，不用重複匯入同一份檔案。 */
export type FlowDeck = {
  id: string
  name: string
  pptxAssetId: string | null
  pages: FlowSlidePage[]
}

/** 接力抽獎的出場順序：接力抽下一位／照名單順序／第一抽隨機排序 */
export type RelayOrder = 'relay' | 'list' | 'shuffle'

export type RelayConfig = {
  order: RelayOrder
  /** null 代表不分區 */
  zone: string | null
  prizeIds: string[]
}

export type FlowStep = {
  id: string
  title: string
  /** ending：抽獎結束頁，固定排在流程最後 */
  kind: 'slides' | 'lottery' | 'relay' | 'interlude' | 'ending'
  /**
   * 本環節要投放的頁，按播放順序。是 `sourcePages` 的子集。
   * 播放控制台翻到最後一頁時進入下一環節；原生視窗也可獨立自由翻整份 PPT。
   */
  slideAssetIds: string[]
  /**
   * 本環節已匯入的全部頁（含被取消勾選的）。
   * 取消勾選只把它從 `slideAssetIds` 裡摘掉，頁本身仍留在這裡，隨時能勾回來，不用重新匯入。
   * 老資料沒有這個欄位，讀取時由 `slideAssetIds` 推導（見 `normalizeFlow`）。
   */
  sourcePages?: FlowSlidePage[]
  /** 原始 PPTX，用於 Windows PowerPoint 原生動畫放映。 */
  pptxAssetId?: string | null
  nativePlayback?: boolean
  /** 每次進入本環節時從第幾張已選頁開始，零基；與來源 PPTX 頁碼無關。 */
  startSlideIndex?: number
  /** 一般抽獎環節的獎項；接力抽獎的獎項在 relay.prizeIds */
  prizeId: string | null
  /** 抽獎環節：輪到之前就列在大螢幕的獎項清單上。預設不顯示，輪到時才出現 */
  show?: boolean
  /** 一般抽獎每輪抽幾位；沒有這個欄位代表一次抽完 */
  batch?: number
  /** 多種獎品的一般抽獎：每種獎品分開抽，一輪只抽一種。這時不看 batch */
  eachGift?: boolean
  /** 接力抽獎環節的設定 */
  relay?: RelayConfig
}

export type EventFlow = {
  steps: FlowStep[]
  /** null 為抽獎大螢幕；deck:<素材 ID> 為直接播放整份 PPT，不建立編排環節。 */
  activeStepId: string | null
  slideIndex: number
  /** 已把獎項排進流程。沒有這個欄位的是舊資料，讀取時補排一次；之後移除的環節不會再自動加回 */
  prizesLoaded?: boolean
  /** 已加入抽獎結束頁。沒有這個欄位時讀取會補一次；之後刪掉就不會再自動加回 */
  endingLoaded?: boolean
  /** PPTX 素材庫：第二輪想用同一份 deck 的另外幾頁時，直接從這裡挑，不必再導一次。 */
  decks?: FlowDeck[]
}

export type WinRecord = {
  id: string
  person: Person
  prizeId: string
  prizeName: string
  gift: string
  /** 對應 Prize.giftItems 的項目；一般獎項沒有這個欄位 */
  giftId?: string
  /** 由接力抽獎抽出時才有：屬於哪一場 */
  relayId?: string
  relayTitle?: string
  /** 同一輪抽獎共享的 round 標識 */
  round: string
  /** ISO 時間串 */
  time: string
}

/** 作廢的中獎記錄：已移出中獎記錄（名額退回），留著備查 */
export type VoidedRecord = WinRecord & {
  /** ISO 時間串 */
  voidedAt: string
  /** 作廢時一併把這個人移出名單 */
  personRemoved?: boolean
}

/** 內建音效（Web Audio 即時合成，不依賴任何音訊檔案） */
export type SfxKey = 'none' | 'tick' | 'chime' | 'drumroll' | 'fanfare' | 'bell'

export type AudioSettings = {
  /** 背景音樂 */
  bgmEnabled: boolean
  bgmVolume: number // 0 ~ 1
  bgmLoop: boolean
  bgmAssetId: string | null
  bgmName: string
  /** 進入大螢幕後自動嘗試播放（瀏覽器通常需要一次使用者互動） */
  bgmAutoplay: boolean
  /** 音效 */
  sfxEnabled: boolean
  sfxVolume: number // 0 ~ 1
  rollSfx: SfxKey
  winSfx: SfxKey
}

export type BackgroundSettings = {
  presetId: string
  imageAssetId: string | null
  imageName: string
  imageOpacity: number // 0 ~ 100
  imageBlur: number // px
  dim: number // 0 ~ 100 壓暗層
  spotlight: boolean
}

/** 得主名單一頁放不下、要分頁時照什麼排：部門、工號、姓名、分區，或維持抽出的順序 */
export type WinnerSort = 'dept' | 'id' | 'name' | 'zone' | 'draw'

export type DrawSettings = {
  /**
   * 每輪抽取人數上限（hi現場式硬限制）。
   *
   * 這裡曾經還有個 `batchDefault`（每輪預設人數），已廢棄：
   * 大螢幕開啟時的「本輪抽取」現在直接取**目前獎項的可用名額**（見 `autoBatchFor`），
   * 切到三等獎就是 30、切到特等獎就是 1，不用再手動加。
   * 老 `settings.json` 裡殘留的 `batchDefault` 欄位會被忽略。
   */
  batchMax: number
  /** 滾動更新間隔 ms */
  rollInterval: number
  /** 自動停止秒數，0 = 手動停止 */
  autoStopSeconds: number
  /** 每人最多中獎次數，1 = 中過不再參與 */
  maxWinsPerPerson: number
  /** 揭曉時每人間隔 ms */
  revealDelay: number
  /** 中獎灑金 */
  confetti: boolean
  /** 抽獎過程音效開關 */
  soundOnDraw: boolean
  /**
   * 部門保底：本輪名額 ≥ 抽獎池中的部門數時，
   * 先給每個部門各留 1 個名額，剩餘名額再全體隨機，保證每個部門至少 1 人中獎。
   * 名額不足覆蓋所有部門時自動失效（退回純隨機）。
   */
  deptCoverage: boolean
  /**
   * 得主名單分頁時的排序（見 src/lib/winnerPages.ts）。沒有這個欄位時照部門；
   * 名單沒有那個欄位（例如沒有部門欄）會自動改用下一個有的。
   */
  winnerSort?: WinnerSort
}

export type StageCopy = {
  kicker: string
  year: string
  title: string
  subtitle: string
  arenaBottom: string
  footerNote: string
  footerBrand: string
}

/** 這次活動的名單設定 */
export type RosterSettings = {
  /** 名單有沒有工號欄；沒有時工號由系統自動產生，畫面與匯出都不顯示 */
  hasId: boolean
  /** 名單有沒有部門欄；沒有時不顯示部門，也不套用部門保底 */
  hasDept: boolean
  /** 事先設定的分區，依設定順序 */
  zones: string[]
}

export type LotteryData = {
  copy: StageCopy
  people: Person[]
  prizes: Prize[]
  records: WinRecord[]
  /** 作廢的中獎記錄，不計入名額與中獎次數 */
  voided: VoidedRecord[]
  audio: AudioSettings
  background: BackgroundSettings
  draw: DrawSettings
  /** 大螢幕上目前選中的獎項 */
  selectedPrizeId: string
  /** 大螢幕上目前設定的一輪人數 */
  batch: number
  /** 主持人手動推進的演出流程。 */
  flow: EventFlow
  roster: RosterSettings
}

export type Phase = 'idle' | 'rolling' | 'done'

/** 單個用戶端的執行時上下文 */
export type StageSnapshot = {
  phase: Phase
  prizeId: string
  batch: number
  winners: Winner[]
  roundLabel: string
}
