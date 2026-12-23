import { useEffect, useMemo, useRef, useState } from 'react'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { nativeDeckOf, reorderSelection, sourcePagesOf } from '../lib/flow'
import type { FlowDeck, FlowSlidePage, FlowStep, Prize } from '../store/types'

function Thumb({ id, alt }: { id: string; alt: string }) {
  const url = useAssetUrl(id)
  return url
    ? <img src={url} alt={alt} loading="lazy" />
    : <span className="slide-thumb-empty" aria-hidden />
}

export type InsertFlowDraft =
  | { kind: 'lottery'; title: string; prizeId: string | null }
  | { kind: 'relay'; title: string }
  | { kind: 'interlude'; title: string }
  | { kind: 'slides'; title: string }
  | { kind: 'pptx'; file: File }

type InsertKind = InsertFlowDraft['kind']

type Props = {
  step: FlowStep
  decks: FlowDeck[]
  prizes: Prize[]
  busy?: boolean
  initialInsertOpen?: boolean
  onPatch: (patch: Partial<FlowStep>) => void
  onInsertFlow: (splitAtSelectedIndex: number, draft: InsertFlowDraft) => void | Promise<void>
  onImportPptx: (file: File) => void
  onImportImages: (files: File[]) => void
  onClose: () => void
}

/**
 * 環節的選頁與插流程面板。
 *
 * 四件事：
 * 1. 本環節的頁可以勾選 / 取消（取消只是不投放，頁仍留在來源清單裡，隨時勾回來）
 * 2. 可在任意已投放頁的前/後直接插入抽獎、過場或新 PPT，系統自動將目前 PPT 拆分為前後兩段
 * 3. 可以從素材庫裡挑同一份 PPT 的另外幾頁加進來 —— 第二輪不用再匯入一次
 * 4. 可以繼續追加匯入新的 PPTX 或圖片到本環節
 */
export function FlowPageEditor({
  step,
  decks,
  prizes,
  busy = false,
  initialInsertOpen = false,
  onPatch,
  onInsertFlow,
  onImportPptx,
  onImportImages,
  onClose,
}: Props) {
  const library = useMemo(() => sourcePagesOf(step), [step])
  const selected = useMemo(() => new Set(step.slideAssetIds), [step])
  const selectedIndexByAsset = useMemo(
    () => new Map(step.slideAssetIds.map((assetId, idx) => [assetId, idx])),
    [step.slideAssetIds],
  )
  const pageByAsset = useMemo(
    () => new Map(library.map((page, idx) => [page.assetId, { page, sourceIndex: idx }])),
    [library],
  )

  const [tab, setTab] = useState<'current' | 'library'>('current')
  const [deckId, setDeckId] = useState(() => decks[0]?.id ?? '')
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(1)
  const [deckFrom, setDeckFrom] = useState(1)
  const [deckTo, setDeckTo] = useState(1)

  const [insertOpen, setInsertOpen] = useState(initialInsertOpen)
  const [insertPos, setInsertPos] = useState(() => (step.slideAssetIds.length > 0 ? 1 : 0))
  const [insertKind, setInsertKind] = useState<InsertKind>('lottery')
  const [insertPrizeId, setInsertPrizeId] = useState(() => prizes[0]?.id ?? '')
  const [insertTitle, setInsertTitle] = useState(() => prizes[0]?.name ? `抽獎 · ${prizes[0].name}` : '抽獎環節')

  const pptInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const insertPptInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (initialInsertOpen) {
      setTab('current')
      setInsertOpen(true)
    }
  }, [initialInsertOpen, step.id])

  useEffect(() => {
    setInsertPos((prev) => Math.max(0, Math.min(step.slideAssetIds.length, prev)))
  }, [step.slideAssetIds.length])

  useEffect(() => {
    if (!insertPrizeId && prizes[0]?.id) {
      setInsertPrizeId(prizes[0].id)
    }
  }, [insertPrizeId, prizes])

  const activeDeck = decks.find((deck) => deck.id === deckId) ?? decks[0] ?? null
  const nativeDeck = nativeDeckOf(step)

  const commit = (pages: FlowSlidePage[], selection: readonly string[]) => {
    onPatch({
      sourcePages: pages,
      slideAssetIds: reorderSelection({ ...step, sourcePages: pages }, selection),
    })
  }

  const toggle = (assetId: string) => {
    const next = new Set(step.slideAssetIds)
    if (next.has(assetId)) next.delete(assetId)
    else next.add(assetId)
    commit(library, [...next])
  }

  const keepRange = () => {
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    commit(library, library.slice(lo - 1, hi).map((page) => page.assetId))
  }

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= library.length) return
    const pages = [...library]
    ;[pages[index], pages[target]] = [pages[target], pages[index]]
    commit(pages, step.slideAssetIds)
  }

  const drop = (assetId: string) => {
    commit(
      library.filter((page) => page.assetId !== assetId),
      step.slideAssetIds.filter((id) => id !== assetId),
    )
  }

  const addFromDeck = () => {
    if (!activeDeck) return
    const known = new Set(library.map((page) => page.assetId))
    const fresh = activeDeck.pages.filter((page) => picked.has(page.assetId) && !known.has(page.assetId))
    if (!fresh.length) return
    commit([...library, ...fresh], [...step.slideAssetIds, ...fresh.map((page) => page.assetId)])
    setPicked(new Set())
    setTab('current')
  }

  const pickDeckRange = () => {
    if (!activeDeck) return
    const lo = Math.min(deckFrom, deckTo)
    const hi = Math.max(deckFrom, deckTo)
    setPicked(new Set(activeDeck.pages.slice(lo - 1, hi).map((page) => page.assetId)))
  }

  const switchInsertKind = (kind: InsertKind) => {
    setInsertKind(kind)
    if (kind === 'lottery') {
      const chosen = prizes.find((p) => p.id === insertPrizeId) ?? prizes[0]
      setInsertPrizeId(chosen?.id ?? '')
      setInsertTitle(chosen ? `抽獎 · ${chosen.name}` : '抽獎環節')
    } else if (kind === 'relay') {
      setInsertTitle('接力抽獎')
    } else if (kind === 'interlude') {
      setInsertTitle('接下來更精彩')
    } else if (kind === 'slides') {
      setInsertTitle('PPT 環節')
    }
  }

  const openInsertAfterSlide = (selectedIdx: number) => {
    setTab('current')
    setInsertPos(selectedIdx + 1)
    setInsertOpen(true)
  }

  const clampedPos = Math.max(0, Math.min(step.slideAssetIds.length, insertPos))
  const willSplit = clampedPos > 0 && clampedPos < step.slideAssetIds.length

  const formatPositionOption = (pos: number) => {
    if (pos === 0) return '本環節之前（第 1 頁前）'
    const assetId = step.slideAssetIds[pos - 1]
    const info = assetId ? pageByAsset.get(assetId) : undefined
    const orig = info?.page.pptxPage ? ` · 原 P${info.page.pptxPage}` : ''
    const suffix = pos === step.slideAssetIds.length ? '（本環節末尾）' : ''
    return `第 ${pos} 頁後${orig}${suffix}`
  }

  const submitInsert = () => {
    if (insertKind === 'pptx') {
      insertPptInput.current?.click()
      return
    }
    const cleanTitle = insertTitle.trim()
    if (insertKind === 'lottery') {
      const chosen = prizes.find((p) => p.id === insertPrizeId) ?? null
      void onInsertFlow(clampedPos, {
        kind: 'lottery',
        title: cleanTitle || (chosen ? `抽獎 · ${chosen.name}` : '抽獎環節'),
        prizeId: chosen?.id ?? null,
      })
    } else if (insertKind === 'relay') {
      void onInsertFlow(clampedPos, { kind: 'relay', title: cleanTitle || '接力抽獎' })
    } else if (insertKind === 'interlude') {
      void onInsertFlow(clampedPos, {
        kind: 'interlude',
        title: cleanTitle || '接下來更精彩',
      })
    } else {
      void onInsertFlow(clampedPos, {
        kind: 'slides',
        title: cleanTitle || 'PPT 環節',
      })
    }
  }

  return (
    <div className="flow-pages">
      <div className="flow-pages-head">
        <div className="flow-pages-tabs">
          <button type="button" className={`chip${tab === 'current' ? ' on' : ''}`} onClick={() => setTab('current')}>
            本環節選頁
          </button>
          <button type="button" className={`chip${tab === 'library' ? ' on' : ''}`} onClick={() => setTab('library')}>
            從素材庫新增
          </button>
        </div>
        <span className="flow-pages-count">
          投放 {step.slideAssetIds.length} / 來源 {library.length} 頁
        </span>
        <button
          type="button"
          className={`btn btn-sm ${insertOpen ? 'btn-primary' : 'btn-outline'}`}
          disabled={busy}
          onClick={() => { setTab('current'); setInsertOpen((open) => !open) }}
        >
          {insertOpen ? '收起插入欄' : '＋ 在任意頁插入流程'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>收起</button>
      </div>

      {tab === 'current' ? (
        <>
          {insertOpen && (
            <form
              className="flow-insert-bar"
              onSubmit={(e) => {
                e.preventDefault()
                submitInsert()
              }}
            >
              <input
                ref={insertPptInput}
                type="file"
                accept=".pptx"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void onInsertFlow(clampedPos, { kind: 'pptx', file })
                  e.target.value = ''
                }}
              />
              <label>插入位置
                <select
                  aria-label="選擇在 PPT 的哪一頁插入流程"
                  value={clampedPos}
                  disabled={busy}
                  onChange={(e) => setInsertPos(Number(e.target.value))}
                >
                  {Array.from({ length: step.slideAssetIds.length + 1 }, (_, pos) => (
                    <option key={pos} value={pos}>{formatPositionOption(pos)}</option>
                  ))}
                </select>
              </label>
              <div className="flow-reuse-modes" role="group" aria-label="插入的流程型別">
                <button type="button" className={`chip${insertKind === 'lottery' ? ' on' : ''}`} aria-pressed={insertKind === 'lottery'} onClick={() => switchInsertKind('lottery')}>抽獎環節</button>
                <button type="button" className={`chip${insertKind === 'relay' ? ' on' : ''}`} aria-pressed={insertKind === 'relay'} onClick={() => switchInsertKind('relay')}>接力抽獎</button>
                <button type="button" className={`chip${insertKind === 'interlude' ? ' on' : ''}`} aria-pressed={insertKind === 'interlude'} onClick={() => switchInsertKind('interlude')}>過場頁</button>
                <button type="button" className={`chip${insertKind === 'pptx' ? ' on' : ''}`} aria-pressed={insertKind === 'pptx'} onClick={() => switchInsertKind('pptx')}>匯入新 PPT</button>
                <button type="button" className={`chip${insertKind === 'slides' ? ' on' : ''}`} aria-pressed={insertKind === 'slides'} onClick={() => switchInsertKind('slides')}>空白 PPT</button>
              </div>
              {insertKind === 'lottery' && (
                <label>獎項
                  <select
                    aria-label="插入抽獎的獎項"
                    value={insertPrizeId}
                    disabled={busy}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setInsertPrizeId(nextId)
                      const prize = prizes.find((p) => p.id === nextId)
                      if (prize) setInsertTitle(`抽獎 · ${prize.name}`)
                    }}
                  >
                    <option value="">暫不指定</option>
                    {prizes.map((prize) => <option key={prize.id} value={prize.id}>{prize.name}（{prize.maxDraw} 名）</option>)}
                  </select>
                </label>
              )}
              {insertKind !== 'pptx' && (
                <label>標題
                  <input
                    className="flow-insert-title"
                    aria-label="插入環節的標題"
                    value={insertTitle}
                    maxLength={40}
                    disabled={busy}
                    onChange={(e) => setInsertTitle(e.target.value)}
                  />
                </label>
              )}
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? '處理中…' : insertKind === 'pptx' ? '選擇 PPTX 並插入' : '確認插入'}
              </button>
              <p className="flow-reuse-hint">
                {willSplit
                  ? `將在${formatPositionOption(clampedPos)}把本 PPT 自動拆分為前後兩段並插入新流程，原生 PowerPoint 放映繼續共用同一視窗。也可直接點下方任意縮圖的「＋ 此頁後插流程」。`
                  : '將在本 PPT 環節的邊界處直接插入新流程（不拆分目前頁碼段）。也可以點選下方任意縮圖的「＋ 此頁後插流程」快速定位。'}
              </p>
            </form>
          )}

          <div className="flow-pages-bar">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => commit(library, library.map((p) => p.assetId))}>全選</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => commit(library, [])}>全不選</button>
            <label className="range-picker">只保留第
              <input type="number" min={1} max={library.length} value={from} aria-label="區間起始頁" onChange={(e) => setFrom(Number(e.target.value) || 1)} />
              –<input type="number" min={1} max={library.length} value={to} aria-label="區間結束頁" onChange={(e) => setTo(Number(e.target.value) || 1)} />
              頁
              <button type="button" className="btn btn-outline btn-sm" onClick={keepRange}>應用</button>
            </label>
          </div>
          {library.length === 0 ? (
            <p className="hint">這一環節還沒有頁。切到「從素材庫新增」挑頁，或直接追加匯入。</p>
          ) : (
            <div className="slide-thumbs">
              {library.map((page, index) => {
                const selectedIdx = selectedIndexByAsset.get(page.assetId)
                const isInsertAnchor = insertOpen && selectedIdx !== undefined && clampedPos === selectedIdx + 1
                return (
                  <div
                    key={page.assetId}
                    className={`slide-thumb${selected.has(page.assetId) ? ' on' : ''}${isInsertAnchor ? ' insert-anchor' : ''}`}
                  >
                    <label className="slide-thumb-pick">
                      <input type="checkbox" checked={selected.has(page.assetId)} onChange={() => toggle(page.assetId)} />
                      <Thumb id={page.assetId} alt={`第 ${index + 1} 頁`} />
                    </label>
                    <div className="slide-thumb-meta">
                      <span>第 {index + 1} 頁{page.pptxPage ? ` · 原 ${page.pptxPage}` : ''}</span>
                      <span className="slide-thumb-ops">
                        <button type="button" aria-label={`上移第 ${index + 1} 頁`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                        <button type="button" aria-label={`下移第 ${index + 1} 頁`} disabled={index === library.length - 1} onClick={() => move(index, 1)}>↓</button>
                        <button type="button" aria-label={`從本環節移除第 ${index + 1} 頁`} onClick={() => drop(page.assetId)}>✕</button>
                      </span>
                    </div>
                    {selectedIdx !== undefined && (
                      <button
                        type="button"
                        className={`slide-thumb-insert${isInsertAnchor ? ' active' : ''}`}
                        disabled={busy}
                        onClick={() => openInsertAfterSlide(selectedIdx)}
                      >
                        {isInsertAnchor ? '▼ 將在此頁後插入' : '＋ 此頁後插流程'}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flow-pages-bar">
            {decks.length === 0 ? (
              <span className="hint">還沒有 PPT 素材。先匯入一份 PPTX，之後每個環節都能從裡面挑頁。</span>
            ) : (
              <>
                <select aria-label="選擇素材" value={activeDeck?.id ?? ''} onChange={(e) => {
                  setDeckId(e.target.value)
                  setPicked(new Set())
                }}>
                  {decks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 頁）</option>)}
                </select>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setPicked(new Set(activeDeck?.pages.map((p) => p.assetId) ?? []))}>全選</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setPicked(new Set())}>清空</button>
                <label className="range-picker">第
                  <input type="number" min={1} max={activeDeck?.pages.length ?? 1} value={deckFrom} aria-label="素材起始頁" onChange={(e) => setDeckFrom(Number(e.target.value) || 1)} />
                  –<input type="number" min={1} max={activeDeck?.pages.length ?? 1} value={deckTo} aria-label="素材結束頁" onChange={(e) => setDeckTo(Number(e.target.value) || 1)} />
                  頁
                  <button type="button" className="btn btn-outline btn-sm" onClick={pickDeckRange}>選中</button>
                </label>
                <button type="button" className="btn btn-primary btn-sm" disabled={!picked.size} onClick={addFromDeck}>
                  新增 {picked.size} 頁到本環節
                </button>
              </>
            )}
          </div>
          {activeDeck && (
            <div className="slide-thumbs">
              {activeDeck.pages.map((page, index) => {
                const already = library.some((item) => item.assetId === page.assetId)
                return (
                  <div key={page.assetId} className={`slide-thumb${picked.has(page.assetId) ? ' on' : ''}${already ? ' dup' : ''}`}>
                    <label className="slide-thumb-pick">
                      <input type="checkbox" checked={picked.has(page.assetId)} onChange={() => setPicked((set) => {
                        const next = new Set(set)
                        if (next.has(page.assetId)) next.delete(page.assetId)
                        else next.add(page.assetId)
                        return next
                      })} />
                      <Thumb id={page.assetId} alt={`素材第 ${index + 1} 頁`} />
                    </label>
                    <div className="slide-thumb-meta">
                      <span>第 {index + 1} 頁{already ? ' · 已在本環節' : ''}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      <div className="flow-pages-bar">
        <input ref={pptInput} type="file" accept=".pptx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportPptx(f); e.target.value = '' }} />
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) onImportImages(files); e.target.value = '' }} />
        <button type="button" className="btn btn-outline btn-sm" onClick={() => pptInput.current?.click()}>＋ 追加匯入 PPTX</button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => imageInput.current?.click()}>＋ 追加匯入圖片</button>
        <span className="hint">
          {step.pptxAssetId && !nativeDeck
            ? '本環節含多來源頁，原生放映會自動退回靜態圖片播放。'
            : '取消勾選只是不投放，頁仍留在來源清單裡，隨時能勾回來。'}
        </span>
      </div>
    </div>
  )
}
