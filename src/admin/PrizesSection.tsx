import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { stepPrizeIds } from '../lib/flow'
import { useStore } from '../store/useStore'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { GiftItemsEditor } from './GiftItemsEditor'
import { NumberInput, Section } from './ui'
import { removeAsset, saveAsset } from '../lib/assets'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { isMultiGift, usedGiftCounts } from '../lib/gifts'
import { BUILTIN_EFFECT_VIDEOS, resolvePrizeEffect } from '../lib/prizeEffect'
import { setUnsaved } from '../lib/unsavedGuard'
import { baseOf, clearStash, dirtyIds, leaveWithDrafts, mergeDrafts, saveEffectOnly, stashedDrafts, toPrize, type PrizeDraft } from '../lib/prizeDrafts'
import type { Prize, PrizeEffectConfig, PrizeEffectTheme, PrizeVideoMode } from '../store/types'

const MEDALS = ['✧', '♔', '✦', '◇', '◈', '❖']

type Draft = PrizeDraft

function VideoMiniPreview({ src, label }: { src: string | null; label: string }) {
  if (!src) {
    return <div className="prize-video-preview empty">{label}（未選擇影片）</div>
  }
  return (
    <div className="prize-video-preview">
      <video src={src} muted loop autoPlay playsInline />
      <span>{label}</span>
    </div>
  )
}

function PrizeEffectEditor({
  prize,
  onChange,
}: {
  prize: Draft
  /** 只給要改的那幾項，由儲存的那一邊套在最新儲存的特效上；回傳有沒有存成功。換掉或清除的舊影片也由那一邊在存好之後刪 */
  onChange: (change: Partial<PrizeEffectConfig>) => boolean
}) {
  const eff = resolvePrizeEffect(prize)
  const introInputRef = useRef<HTMLInputElement>(null)
  const bgInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState<'intro' | 'bg' | null>(null)

  const customIntroUrl = useAssetUrl(eff.introAssetId)
  const customBgUrl = useAssetUrl(eff.bgAssetId)

  const introPreviewSrc = eff.introMode === 'builtin'
    ? BUILTIN_EFFECT_VIDEOS[eff.theme].intro
    : eff.introMode === 'custom'
      ? customIntroUrl
      : null

  const bgPreviewSrc = eff.bgMode === 'builtin'
    ? BUILTIN_EFFECT_VIDEOS[eff.theme].bg
    : eff.bgMode === 'custom'
      ? customBgUrl
      : null

  // 不在這裡和 eff 合併：上傳影片要一段時間，等它完成時 eff 可能已經是舊的
  const patch = onChange

  const handleUpload = async (slot: 'intro' | 'bg', file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('video/') && !/\.(mp4|webm|ogv|mov)$/i.test(file.name)) {
      toastError('請選擇 MP4 或 WebM 格式的影片檔案')
      return
    }
    setUploading(slot)
    try {
      const saved = await saveAsset(file)
      if (!saved) throw new Error('影片儲存失敗，請檢查檔案大小或本地服務')
      const ok = slot === 'intro'
        ? patch({ videoEnabled: true, introMode: 'custom', introAssetId: saved.id, introName: file.name })
        : patch({ videoEnabled: true, bgMode: 'custom', bgAssetId: saved.id, bgName: file.name })
      if (ok) toast(`已上傳${slot === 'intro' ? '開獎片頭' : '動態背景'}影片：${file.name}`)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '影片上傳失敗')
    } finally {
      setUploading(null)
    }
  }

  const clearCustom = (slot: 'intro' | 'bg') => {
    if (slot === 'intro') {
      if (patch({ introMode: 'builtin', introAssetId: null, introName: '' })) toast('已恢復為內建開獎片頭')
    } else if (patch({ bgMode: 'builtin', bgAssetId: null, bgName: '' })) {
      toast('已恢復為內建動態影片背景')
    }
  }

  const modeChips: Array<{ value: PrizeVideoMode; label: string }> = [
    { value: 'builtin', label: '內建高畫質影片' },
    { value: 'custom', label: '自訂 MP4/WebM' },
    { value: 'none', label: '關閉' },
  ]

  return (
    <div className="prize-effect-panel">
      <div className="prize-effect-row">
        <label className="prize-effect-toggle">
          <input
            type="checkbox"
            checked={eff.videoEnabled}
            onChange={(e) => {
              const on = e.target.checked
              patch({
                videoEnabled: on,
                introMode: on && eff.introMode === 'none' && eff.bgMode === 'none' ? 'builtin' : eff.introMode,
                bgMode: on && eff.introMode === 'none' && eff.bgMode === 'none' ? 'builtin' : eff.bgMode,
              })
            }}
          />
          <strong>啟用「{prize.name || '該獎項'}」專屬影片特效</strong>
        </label>

        {eff.videoEnabled && (
          <div className="prize-effect-theme" role="group" aria-label="內建影片配色主題">
            <span>內建配色</span>
            {([
              { id: 'gold', label: '✦ 璀璨金色（一等獎推薦）' },
              { id: 'crimson', label: '✦ 盛典中國紅（特等獎推薦）' },
            ] as Array<{ id: PrizeEffectTheme; label: string }>).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`chip${eff.theme === opt.id ? ' on' : ''}`}
                aria-pressed={eff.theme === opt.id}
                onClick={() => patch({ theme: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {eff.videoEnabled && (
        <>
          <div className="prize-effect-grid">
            <div className="prize-effect-card">
              <div className="prize-effect-card-head">
                <strong>開獎前導片頭</strong>
                <small>點開始抽獎先播放片頭，播完自動進入滾動（可點選跳過）</small>
              </div>
              <div className="prize-effect-chips">
                {modeChips.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    className={`chip${eff.introMode === m.value ? ' on' : ''}`}
                    aria-pressed={eff.introMode === m.value}
                    onClick={() => patch({ introMode: m.value })}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {eff.introMode === 'custom' && (
                <div className="prize-effect-upload">
                  <input
                    ref={introInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/ogg,.mp4,.webm"
                    hidden
                    onChange={(e) => { void handleUpload('intro', e.target.files?.[0]); e.target.value = '' }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={uploading === 'intro'}
                    onClick={() => introInputRef.current?.click()}
                  >
                    {uploading === 'intro' ? '上傳中…' : eff.introAssetId ? '替換片頭影片' : '⇪ 上傳片頭影片'}
                  </button>
                  {eff.introName && <span className="prize-video-name" title={eff.introName}>{eff.introName}</span>}
                  {eff.introAssetId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => clearCustom('intro')}>清除</button>
                  )}
                </div>
              )}
              {eff.introMode !== 'none' && <VideoMiniPreview src={introPreviewSrc} label="片頭預覽" />}
            </div>

            <div className="prize-effect-card">
              <div className="prize-effect-card-head">
                <strong>滾動與揭曉動態背景</strong>
                <small>在姓名牆後方循環播放，配合即時煙花禮炮，前景姓名清晰銳利</small>
              </div>
              <div className="prize-effect-chips">
                {modeChips.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    className={`chip${eff.bgMode === m.value ? ' on' : ''}`}
                    aria-pressed={eff.bgMode === m.value}
                    onClick={() => patch({ bgMode: m.value })}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {eff.bgMode === 'custom' && (
                <div className="prize-effect-upload">
                  <input
                    ref={bgInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/ogg,.mp4,.webm"
                    hidden
                    onChange={(e) => { void handleUpload('bg', e.target.files?.[0]); e.target.value = '' }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={uploading === 'bg'}
                    onClick={() => bgInputRef.current?.click()}
                  >
                    {uploading === 'bg' ? '上傳中…' : eff.bgAssetId ? '替換背景影片' : '⇪ 上傳背景影片'}
                  </button>
                  {eff.bgName && <span className="prize-video-name" title={eff.bgName}>{eff.bgName}</span>}
                  {eff.bgAssetId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => clearCustom('bg')}>清除</button>
                  )}
                </div>
              )}
              {eff.bgMode !== 'none' && <VideoMiniPreview src={bgPreviewSrc} label="循環背景預覽" />}
            </div>
          </div>

          <label className="prize-effect-mute">
            <input
              type="checkbox"
              checked={eff.muted}
              onChange={(e) => patch({ muted: e.target.checked })}
            />
            影片靜音播放（推薦開啟，避免與背景音樂和抽獎音效衝突；上傳自帶配樂的片頭影片時可取消勾選）
          </label>
        </>
      )}
    </div>
  )
}

export function PrizesSection() {
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const savePrizes = useStore((s) => s.savePrizes)
  const addPrize = useStore((s) => s.addPrize)
  const removePrize = useStore((s) => s.removePrize)
  const movePrize = useStore((s) => s.movePrize)
  const updateDraw = useStore((s) => s.updateDraw)
  const draw = useStore((s) => s.draw)
  const flow = useStore((s) => s.flow)

  // 上次離開這一頁時內容有問題、沒能儲存的修改：接著改（這段時間被別處改過的獎項不留）
  const [restored] = useState(() => stashedDrafts(prizes))
  const [drafts, setDrafts] = useState<Draft[]>(() => mergeDrafts(restored.rows, prizes, baseOf(prizes)))
  useEffect(() => {
    if (restored.dropped > 0) toastError(`有 ${restored.dropped} 個獎項在這段時間被改過或刪除，先前沒儲存的修改沒有保留`)
  }, [restored])
  const [askDelete, setAskDelete] = useState<string | null>(null)
  const [openEffectId, setOpenEffectId] = useState<string | null>(null)
  const [openGiftsId, setOpenGiftsId] = useState<string | null>(null)

  const usage = useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of records) map[r.prizeId] = (map[r.prizeId] ?? 0) + 1
    return map
  }, [records])

  /** 草稿是從哪一版已儲存的內容改起的，用來分辨哪些欄位是自己改的 */
  const baseRef = useRef(baseOf(prizes))

  // 從 store 同步草稿，儲存後寫回 store。
  // 自己改過還沒儲存的欄位要保留：否則打到一半按「新增獎項」，或現場剛好開獎，整份獎品清單就沒了。
  // 其他欄位跟著最新的內容，別的視窗剛存的修改才不會被這一頁蓋回去。
  useEffect(() => {
    const base = baseRef.current
    baseRef.current = baseOf(prizes)
    setDrafts((rows) => mergeDrafts(rows, prizes, base, usage))
  }, [prizes, usage])

  const patchDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const dirty = useMemo(() => new Set(dirtyIds(drafts, prizes)), [drafts, prizes])

  // 直接關閉視窗時頁面來不及儲存：有沒儲存的修改就先擋下來提醒
  useEffect(() => {
    setUnsaved('prizes', dirty.size ? `「獎項設定」有 ${dirty.size} 個獎項的修改還沒儲存。` : null)
  }, [dirty.size])

  // 沒按儲存就切到別頁：內容沒問題就自動儲存，有問題就留著，回來可以繼續改
  const latestDrafts = useRef(drafts)
  latestDrafts.current = drafts
  useEffect(() => () => {
    const store = useStore.getState()
    const res = leaveWithDrafts(latestDrafts.current, baseRef.current, store.prizes, store.savePrizes)
    if (res.status === 'saved') toast('獎項的修改已自動儲存')
    if (res.status === 'kept') toastError(`獎項的修改還沒儲存：${res.reason}。回到「獎項設定」修正後再儲存`)
    // 內容有問題而留著的修改只在這個視窗裡，關閉視窗前一樣要提醒。
    // 每次現問：那個獎項之後被別處改過或刪掉的話，留著的修改回來時就會放棄，不必再提醒
    const reason = res.status === 'kept' ? res.reason : null
    setUnsaved('prizes', reason === null ? null : () => (stashedDrafts(useStore.getState().prizes).rows.length ? `「獎項設定」有修改還沒儲存：${reason}。` : null))
  }, [])

  const revert = () => {
    clearStash()
    setDrafts(prizes.map((p) => ({ ...p, usage: usage[p.id] ?? 0 })))
    toast('已還原成上次儲存的內容')
  }

  /**
   * 影片特效開關/上傳即時持久化，避免使用者上傳完影片忘記點右上角儲存。
   * 只存這一個獎項的特效：其他獎項改到一半的內容不會被一起存進去。畫面上的特效跟著儲存的內容更新。
   */
  const updatePrizeEffect = (id: string, change: Partial<PrizeEffectConfig>) => {
    const shown = drafts.find((d) => d.id === id)
    const next = (saved: Prize | undefined) => ({ ...resolvePrizeEffect(saved ?? shown ?? { name: '' }), ...change })
    const res = saveEffectOnly(useStore.getState().prizes, id, next, savePrizes)
    // 存好了才刪換掉的舊影片；沒存成功就刪剛上傳的，舊的留著
    for (const asset of res.drop) void removeAsset(asset)
    if (!res.ok) toastError(res.reason ?? '特效配置儲存失敗')
    return res.ok
  }

  const handleSave = () => {
    const res = savePrizes(drafts.map(toPrize))
    if (!res.ok) {
      toastError(res.reason ?? '儲存失敗')
      return
    }
    clearStash()
    toast('獎項已儲存')
  }

  const placeOf = (id: string) => {
    const at = flow.steps.flatMap((step, i) => (stepPrizeIds(step).includes(id) ? [i + 1] : []))
    return at.length ? `流程第 ${at.join('、')} 步` : '未排入流程'
  }
  const totalPrizes = drafts.reduce((sum, d) => sum + (Number.isFinite(d.total) ? d.total : 0), 0)
  /** 實際能抽出的總量 = 每個獎項 min(獎品數量, 最大抽出量) 之和 */
  const totalDrawable = drafts.reduce(
    (sum, d) => sum + Math.max(0, Math.min(Number(d.total) || 0, Number(d.maxDraw) || 0)),
    0,
  )

  return (
    <>
      <Section
        title="獎項設定"
        sub={`共 ${drafts.length} 個獎項 · 獎品 ${totalPrizes} 份 · 本輪可抽 ${totalDrawable} 份`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                const prize = addPrize()
                const at = useStore.getState().flow.steps.findIndex((step) => stepPrizeIds(step).includes(prize.id))
                toast(`已新增獎項，排在流程第 ${at + 1} 步，記得改名稱與數量後儲存`)
              }}
            >
              ＋ 新增獎項
            </button>
            {dirty.size > 0 && (
              <>
                <span role="status" style={{ fontSize: 12.5, color: 'var(--gold)' }}>
                  有 {dirty.size} 個獎項還沒儲存
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={revert}>
                  還原
                </button>
              </>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSave}>
              儲存獎項
            </button>
          </>
        }
      >
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginBottom: 16, lineHeight: 1.8 }}>
          這裡只設定獎品本身。每個獎項會自動排進<Link to="/admin/flow" style={{ color: 'var(--gold)' }}>「流程編排」</Link>，
          抽獎順序、抽法、每輪人數，以及要不要先顯示在大螢幕，都在那裡設定。
          「最大抽出量」是今晚最多抽幾份，預設與獎品數量一致。獎項請由大獎排到小獎，抽獎預設由小獎抽到大獎；用 ↑ ↓ 調整時流程會跟著變，在「流程編排」自己排過順序的部分則不動。
        </p>

        {drafts.map((p, i) => {
          const eff = resolvePrizeEffect(p)
          const hasCustom = eff.introMode === 'custom' || eff.bgMode === 'custom'
          const effectBadge = !eff.videoEnabled
            ? '影片特效'
            : hasCustom
              ? '影片 · 自訂'
              : eff.theme === 'crimson'
                ? '影片 · 中國紅'
                : '影片 · 璀璨金'
          return (
            <div className="prize-row-wrap" key={p.id}>
              <div className="prize-row">
                <label className="field">
                  <span>
                    {MEDALS[i % MEDALS.length]} 獎項名稱
                  </span>
                  <input
                    type="text"
                    maxLength={20}
                    value={p.name}
                    onChange={(e) => patchDraft(p.id, { name: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>獎品說明</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={p.gift}
                    onChange={(e) => patchDraft(p.id, { gift: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>獎品數量</span>
                  <NumberInput
                    value={p.total}
                    min={Math.max(1, p.usage)}
                    max={10000}
                    onChange={(v) =>
                      patchDraft(p.id, {
                        total: v,
                        // 沒單獨調過抽出量時跟隨獎品數量；調過則只做上限收斂
                        maxDraw: p.maxDraw === p.total ? v : Math.min(p.maxDraw, v),
                      })
                    }
                    ariaLabel={`${p.name} 獎品數量`}
                    disabled={isMultiGift(p)}
                  />
                </label>

                <label className="field" title="今晚最多抽出多少個，預設與獎品數量一致">
                  <span>最大抽出量</span>
                  <NumberInput
                    value={p.maxDraw}
                    min={Math.max(1, p.usage)}
                    max={Math.max(p.total, 1)}
                    onChange={(v) => patchDraft(p.id, { maxDraw: v })}
                    ariaLabel={`${p.name} 最大抽出量`}
                    disabled={isMultiGift(p)}
                  />
                </label>

                <span className="usage">
                  已抽 {p.usage}
                  <br />
                  剩 {Math.max(0, Math.min(p.total, p.maxDraw) - p.usage)}
                </span>

                <div className="prize-row-ops">
                  <small className="prize-place">
                    {placeOf(p.id)}
                    {dirty.has(p.id) && ' · 未儲存'}
                  </small>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={i === 0} aria-label={`${p.name} 往上移`} title="往上移" onClick={() => movePrize(p.id, -1)}>
                    ↑
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={i === drafts.length - 1} aria-label={`${p.name} 往下移`} title="往下移" onClick={() => movePrize(p.id, 1)}>
                    ↓
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${openGiftsId === p.id ? 'btn-primary' : isMultiGift(p) ? 'btn-outline' : 'btn-ghost'}`}
                    onClick={() => setOpenGiftsId(openGiftsId === p.id ? null : p.id)}
                  >
                    {isMultiGift(p) ? `多種獎品 · ${p.giftItems!.length} 項` : '多種獎品'}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${openEffectId === p.id ? 'btn-primary' : eff.videoEnabled ? 'btn-outline' : 'btn-ghost'}`}
                    onClick={() => setOpenEffectId(openEffectId === p.id ? null : p.id)}
                  >
                    {effectBadge}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={p.usage > 0 || drafts.length <= 1}
                    title={p.usage > 0 ? '該獎項已產生中獎記錄，無法刪除' : ''}
                    onClick={() => setAskDelete(p.id)}
                  >
                    刪除
                  </button>
                </div>
              </div>

              {openGiftsId === p.id && (
                <GiftItemsEditor
                  prize={p}
                  used={p.usage}
                  usedByGift={usedGiftCounts(records, p.id)}
                  batchMax={draw.batchMax}
                  onChange={(patch) => patchDraft(p.id, patch)}
                  onRaiseBatchMax={(n) => updateDraw({ batchMax: n })}
                />
              )}

              {openEffectId === p.id && (
                <PrizeEffectEditor
                  prize={p}
                  onChange={(change) => updatePrizeEffect(p.id, change)}
                />
              )}
            </div>
          )
        })}

        {drafts.length === 0 && <p className="empty">還沒有獎項，點右上角新增一個。</p>}
      </Section>

      <ConfirmDialog
        open={!!askDelete}
        danger
        title="刪除這個獎項？"
        message={`「${drafts.find((d) => d.id === askDelete)?.name ?? ''}」將被移除，此操作無法復原。`}
        confirmText="刪除"
        onConfirm={() => {
          if (askDelete) {
            const res = removePrize(askDelete)
            if (!res.ok) toastError(res.reason ?? '刪除失敗')
            else toast('獎項已刪除')
          }
          setAskDelete(null)
        }}
        onCancel={() => setAskDelete(null)}
      />
    </>
  )
}
