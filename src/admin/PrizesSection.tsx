import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { GiftItemsEditor } from './GiftItemsEditor'
import { NumberInput, Section } from './ui'
import { partitionMergedDeptGroups } from '../lib/draw'
import { removeAsset, saveAsset } from '../lib/assets'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { isMultiGift, usedGiftCounts } from '../lib/gifts'
import { BUILTIN_EFFECT_VIDEOS, resolvePrizeEffect } from '../lib/prizeEffect'
import type { Prize, PrizeEffectConfig, PrizeEffectTheme, PrizeVideoMode } from '../store/types'

const MEDALS = ['✧', '♔', '✦', '◇', '◈', '❖']

type Draft = Prize & { usage: number }

/** 草稿 → 可儲存的獎項：去掉統計欄位與首尾空白 */
function toPrize({ usage: _usage, ...p }: Draft): Prize {
  return {
    ...p,
    name: p.name.trim(),
    gift: p.gift.trim(),
    ...(p.giftItems ? { giftItems: p.giftItems.map((item) => ({ ...item, name: item.name.trim() })) } : {}),
  }
}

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
  onChange: (next: PrizeEffectConfig) => void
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

  const patch = (partial: Partial<PrizeEffectConfig>) => {
    onChange({ ...eff, ...partial })
  }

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
      const prevId = slot === 'intro' ? eff.introAssetId : eff.bgAssetId
      if (prevId) void removeAsset(prevId)
      if (slot === 'intro') {
        patch({ videoEnabled: true, introMode: 'custom', introAssetId: saved.id, introName: file.name })
      } else {
        patch({ videoEnabled: true, bgMode: 'custom', bgAssetId: saved.id, bgName: file.name })
      }
      toast(`已上傳${slot === 'intro' ? '開獎片頭' : '動態背景'}影片：${file.name}`)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '影片上傳失敗')
    } finally {
      setUploading(null)
    }
  }

  const clearCustom = (slot: 'intro' | 'bg') => {
    if (slot === 'intro') {
      if (eff.introAssetId) void removeAsset(eff.introAssetId)
      patch({ introMode: 'builtin', introAssetId: null, introName: '' })
      toast('已恢復為內建開獎片頭')
    } else {
      if (eff.bgAssetId) void removeAsset(eff.bgAssetId)
      patch({ bgMode: 'builtin', bgAssetId: null, bgName: '' })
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
  const updateDraw = useStore((s) => s.updateDraw)
  const draw = useStore((s) => s.draw)
  const people = useStore((s) => s.people)

  /** 合併 <5 人小部門後的有效保底分組數 —— 決定「部門保底」要到多少人一輪才會生效 */
  const deptPart = useMemo(() => partitionMergedDeptGroups(people), [people])
  const deptCount = deptPart.groups.size

  const [drafts, setDrafts] = useState<Draft[]>([])
  const [askDelete, setAskDelete] = useState<string | null>(null)
  const [openEffectId, setOpenEffectId] = useState<string | null>(null)
  const [openGiftsId, setOpenGiftsId] = useState<string | null>(null)

  const usage = useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of records) map[r.prizeId] = (map[r.prizeId] ?? 0) + 1
    return map
  }, [records])

  /** 上次從 store 同步進來的版本，用來判斷哪些列有未儲存的修改 */
  const syncedRef = useRef(new Map<string, string>())

  // 從 store 同步草稿，儲存後寫回 store。
  // 還沒儲存的列要保留：否則打到一半按「新增獎項」，或現場剛好開獎，整份獎品清單就沒了。
  useEffect(() => {
    const synced = syncedRef.current
    syncedRef.current = new Map(prizes.map((p) => [p.id, JSON.stringify(toPrize({ ...p, usage: 0 }))]))
    setDrafts((rows) =>
      prizes.map((p) => {
        const row = rows.find((r) => r.id === p.id)
        const dirty = !!row && synced.has(p.id) && JSON.stringify(toPrize(row)) !== synced.get(p.id)
        return { ...(dirty ? { ...row, zones: p.zones } : p), usage: usage[p.id] ?? 0 }
      }),
    )
  }, [prizes, usage])

  const patchDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  /** 影片特效開關/上傳即時持久化，避免使用者上傳完影片忘記點右上角儲存 */
  const updatePrizeEffect = (id: string, nextEffect: PrizeEffectConfig) => {
    const nextDrafts = drafts.map((r) => (r.id === id ? { ...r, effect: nextEffect } : r))
    setDrafts(nextDrafts)
    const res = savePrizes(nextDrafts.map(toPrize))
    if (!res.ok) toastError(res.reason ?? '特效配置儲存失敗')
  }

  const handleSave = () => {
    const res = savePrizes(drafts.map(toPrize))
    if (!res.ok) {
      toastError(res.reason ?? '儲存失敗')
      return
    }
    toast('獎項已儲存')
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
                addPrize()
                toast('已新增獎項，記得儲存')
              }}
            >
              ＋ 新增獎項
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSave}>
              儲存獎項
            </button>
          </>
        }
      >
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginBottom: 16 }}>
          「獎品數量」是實際準備了多少份；「最大抽出量」是今晚最多抽多少個，
          <strong style={{ color: 'var(--muted)' }}>新增獎項時預設與獎品數量一致</strong>。
          想在同一輪抽出多種不同獎品，點該獎項的<strong style={{ color: 'var(--muted)' }}>「多種獎品」</strong>逐項設定。
          特等獎預設開啟<strong style={{ color: '#ff9c8a' }}>盛典中國紅</strong>影片特效，一等獎預設開啟<strong style={{ color: 'var(--gold)' }}>璀璨金色</strong>影片特效；點選任意獎項的「影片特效」均可按需開關或上傳自己的 MP4 / WebM 影片。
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
                  onChange={(nextEff) => updatePrizeEffect(p.id, nextEff)}
                />
              )}
            </div>
          )
        })}

        {drafts.length === 0 && <p className="empty">還沒有獎項，點右上角新增一個。</p>}
      </Section>

      <Section title="每輪抽取人數" sub="ROUND LIMIT">
        <label className="field" style={{ maxWidth: 300 }}>
          <span>每輪人數上限（硬限制）</span>
          <NumberInput
            value={draw.batchMax}
            min={1}
            max={2000}
            onChange={(v) => updateDraw({ batchMax: v })}
          />
          <span className="hint">大螢幕與控制台的「＋」最多只能加到這個人數的上限</span>
        </label>

        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.8, marginTop: 4 }}>
          大螢幕開啟或切換獎項時，「本輪抽取」自動等於<b>該獎項還能抽幾個</b>
          —— 切到三等獎就是 30、切到特等獎就是 1，不用手動加。
          實際抽取還會同時受上面這個人數的上限、該獎項剩餘名額、抽獎池剩餘人數限制，
          幾者取最小值。
        </p>

        {draw.deptCoverage && deptCount > 0 && draw.batchMax < deptCount && (
          <p style={{ fontSize: 12.5, color: 'var(--danger-text)', lineHeight: 1.7 }}>
            ⚠ 目前上限 {draw.batchMax} 人，低於名單合併後的 {deptCount} 個保底分組
            {deptPart.smallDeptNames.size > 0
              ? `（已將 ${deptPart.smallDeptNames.size} 個不滿 ${deptPart.smallDeptThreshold} 人的小部門合併為 1 組）`
              : ''}
            —— 「部門保底」永遠不會生效。要保證每個分組都有人中獎，
            請把上限調到 <b>{deptCount}</b> 或更高。
          </p>
        )}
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
