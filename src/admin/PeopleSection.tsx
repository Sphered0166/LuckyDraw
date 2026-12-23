import { useMemo, useRef, useState } from 'react'
import { useStore, winnerIds } from '../store/useStore'
import { parsePeople } from '../lib/csv'
import {
  editZones,
  inZone,
  listZones,
  MAX_ZONE_LENGTH,
  normalizeZone,
  suspectedDuplicates,
  zoneLabel,
  zonesOf,
  type ZoneEdit,
} from '../lib/zones'
import { BinaryFileError, ENCODING_LABELS, readTextFile } from '../lib/encoding'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

/** 匯入選單中「新分區…」的值；分區名稱不會含有換行，不會撞名 */
const NEW_ZONE = '\n'

const ZONE_EDIT_LABELS: Record<ZoneEdit, string> = { add: '加入分區', only: '改成只屬於', remove: '移出分區' }

type ImportSummary = { added: number; merged: number; rezoned: number; conflicts: string[]; ambiguous: string[] }

const sampleOf = (list: readonly string[]) => list.slice(0, 5).join('、') + (list.length > 5 ? ` 等 ${list.length} 筆` : '')

export function PeopleSection() {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const addPeople = useStore((s) => s.addPeople)
  const setPeopleZones = useStore((s) => s.setPeopleZones)
  const removePerson = useStore((s) => s.removePerson)
  const clearPending = useStore((s) => s.clearPending)
  const loadDemo = useStore((s) => s.loadDemo)

  const [raw, setRaw] = useState('')
  const [query, setQuery] = useState('')
  const [askClear, setAskClear] = useState(false)
  /** null = 不依分區篩選；空字串 = 只看未分區 */
  const [zoneFilter, setZoneFilter] = useState<string | null>(null)
  const [zoneInput, setZoneInput] = useState('')
  const [askZone, setAskZone] = useState(false)
  const [zoneEdit, setZoneEdit] = useState<ZoneEdit>('add')
  const [onlySuspects, setOnlySuspects] = useState(false)
  /** 匯入目標；空字串 = 不分區 */
  const [importZone, setImportZone] = useState('')
  const [newZone, setNewZone] = useState('')
  const [replaceZones, setReplaceZones] = useState(false)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const winners = useMemo(() => winnerIds(records), [records])

  const suspects = useMemo(() => suspectedDuplicates(people), [people])
  const showSuspects = onlySuspects && suspects.size > 0

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return people.filter(
      (p) =>
        (zoneFilter === null || inZone(p, zoneFilter)) &&
        (!showSuspects || suspects.has(p.id)) &&
        (!q || `${p.name}${p.dept}${p.id}`.toLowerCase().includes(q)),
    )
  }, [people, query, zoneFilter, showSuspects, suspects])

  const zones = useMemo(() => listZones(people, prizes), [people, prizes])
  const namedZones = zones.filter(Boolean)
  const targetZone = normalizeZone(zoneInput)
  const canEditZone = filtered.length > 0 && (targetZone !== '' || (zoneEdit === 'only' && namedZones.length > 0))

  const handleImport = () => {
    if (!raw.trim()) {
      toastError('請先貼上或匯入名單內容')
      return
    }
    const zone = importZone === NEW_ZONE ? normalizeZone(newZone) : importZone
    if (importZone === NEW_ZONE && !zone) {
      toastError('請輸入新分區的名稱')
      return
    }
    const result = parsePeople(raw, people, { zone, replaceZones })
    if (!result.added && !result.merged && !result.conflicts.length && !result.ambiguous.length) {
      toastError('沒有解析到有效名單')
      return
    }
    addPeople(result.people)
    setPeopleZones(result.zones)
    setRaw('')
    if (importZone === NEW_ZONE) {
      setImportZone(zone)
      setNewZone('')
    }
    setSummary({ added: result.added, merged: result.merged, rezoned: result.zones.size, conflicts: result.conflicts, ambiguous: result.ambiguous })
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const { text, encoding, guessed, broken } = await readTextFile(file)
      setRaw(text)
      if (broken > 0) {
        toastError(`檔案已讀入，但裡面有 ${broken} 個無法識別的字元，編碼可能仍不對`)
        return
      }
      const label = ENCODING_LABELS[encoding]
      toast(`已讀入 ${file.name}（${label}${guessed ? ' · 自動識別' : ''}），確認後點「新增名單」`)
    } catch (err) {
      if (err instanceof BinaryFileError) {
        toastError(`${err.format} 不是純文字，請在 Excel 裡「另存新檔 → CSV UTF-8 (逗號分隔)」後再匯入`)
        return
      }
      toastError('檔案讀取失敗，請換一個檔案重試')
    }
  }

  const handleExportPeople = () => {
    const csv =
      '\uFEFF' +
      [['姓名', '部門', '工號', '分區'], ...people.map((p) => [p.name, p.dept, p.id, zonesOf(p).join('、')])]
        .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(','))
        .join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = '參與名單.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <>
      <Section
        title="匯入參與名單"
        sub="每行一人：姓名,部門,工號（部門和工號可省略）；要匯入分區請加表頭"
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt"
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}>
              ⇪ 匯入 CSV / TXT
            </button>
          </>
        }
      >
        <textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          spellCheck={false}
          aria-label="名單內容"
          placeholder={'姓名,部門,工號,分區\n張三,研發部,001,資深\n李四,市場部,002,資深、主管'}
        />
        <div className="row" style={{ marginBottom: 12 }}>
          <span style={{ fontSize: 13.5 }}>這份名單屬於</span>
          <select
            aria-label="匯入到哪個分區"
            value={importZone}
            onChange={(e) => setImportZone(e.target.value)}
            style={{ maxWidth: 300 }}
          >
            <option value="">不分區（所有分區合併、去除重複）</option>
            {namedZones.map((z) => <option key={z} value={z}>分區：{z}</option>)}
            <option value={NEW_ZONE}>新分區…</option>
          </select>
          {importZone === NEW_ZONE && (
            <input
              type="text"
              value={newZone}
              maxLength={MAX_ZONE_LENGTH}
              onChange={(e) => setNewZone(e.target.value)}
              placeholder="新分區名稱，例如 資深"
              aria-label="新分區名稱"
              style={{ maxWidth: 200 }}
            />
          )}
          <label className="prize-effect-toggle" title="例如新人升為資深，不想再保留原本的「新人」分區時使用">
            <input type="checkbox" checked={replaceZones} onChange={(e) => setReplaceZones(e.target.checked)} />
            已在名單中的人，用這次的分區取代原本的
          </label>
        </div>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={handleImport}>
            新增名單
          </button>
          <span className="hint" style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            自動識別 UTF-8 / Big5 / GBK / UTF-16 編碼，Excel 另存為 CSV 可直接匯入；支援逗號 / 全形逗號 /
            Tab 分隔，帶表頭會自動識別列順序；同一人不會重複加入：有工號比對工號，沒有工號比對姓名與部門。
            檔案有「分區」欄時一併匯入，多個分區用「、」隔開。
          </span>
        </div>
        {summary && (
          <div className="notice" role="status" style={{ marginTop: 14 }}>
            <span>✦</span>
            <div>
              <strong>
                新增 {summary.added} 人，合併重複 {summary.merged} 筆，更新 {summary.rezoned} 人的分區
              </strong>
              {summary.conflicts.length > 0 && (
                <div className="gift-warn">
                  工號相同但姓名不同，未匯入，請確認後修正檔案：{sampleOf(summary.conflicts)}
                </div>
              )}
              {summary.ambiguous.length > 0 && (
                <div className="gift-warn">
                  名單中有多位同名同部門的人，這些列沒有工號無法判斷是誰，未匯入，請補上工號：{sampleOf(summary.ambiguous)}
                </div>
              )}
            </div>
          </div>
        )}
      </Section>

      <Section
        title="名單總覽"
        sub={`共 ${people.length} 人 · 待抽獎 ${people.length - winners.size} 人 · 已中獎 ${winners.size} 人`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                loadDemo(false)
                toast('已追加 300 位示範資料')
              }}
            >
              ✦ 載入示範名單
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleExportPeople}>
              ↓ 匯出名單
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setAskClear(true)}
              disabled={people.length === winners.size}
            >
              清除未中獎名單
            </button>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋姓名 / 部門 / 工號"
            style={{ maxWidth: 320 }}
          />
          {namedZones.length > 0 && (
            <select
              aria-label="依分區篩選"
              value={zoneFilter === null ? 'all' : `z:${zoneFilter}`}
              onChange={(e) => setZoneFilter(e.target.value === 'all' ? null : e.target.value.slice(2))}
              style={{ maxWidth: 180 }}
            >
              <option value="all">全部分區</option>
              {zones.map((z) => (
                <option key={z} value={`z:${z}`}>{zoneLabel(z)}</option>
              ))}
            </select>
          )}
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            {query || zoneFilter !== null || showSuspects ? `符合 ${filtered.length} 條` : `共 ${people.length} 條`}
          </span>
        </div>

        {suspects.size > 0 && (
          <div className="row" style={{ marginBottom: 14 }}>
            <span className="gift-warn">
              有 {suspects.size} 筆姓名與部門相同、工號不同。若是同一人，他的中獎機會會變多，請移除多餘的那筆。
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setOnlySuspects(!onlySuspects)}>
              {showSuspects ? '顯示全部' : '只看這些'}
            </button>
          </div>
        )}

        <div className="row" style={{ marginBottom: 14 }}>
          <select
            aria-label="分區變更方式"
            value={zoneEdit}
            onChange={(e) => setZoneEdit(e.target.value as ZoneEdit)}
            style={{ maxWidth: 140 }}
          >
            {(Object.keys(ZONE_EDIT_LABELS) as ZoneEdit[]).map((k) => (
              <option key={k} value={k}>{ZONE_EDIT_LABELS[k]}</option>
            ))}
          </select>
          <input
            type="text"
            list="zone-options"
            value={zoneInput}
            maxLength={MAX_ZONE_LENGTH}
            onChange={(e) => setZoneInput(e.target.value)}
            placeholder="分區名稱，例如 資深"
            aria-label="分區名稱"
            style={{ maxWidth: 200 }}
          />
          <datalist id="zone-options">
            {namedZones.map((z) => <option key={z} value={z} />)}
          </datalist>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={!canEditZone}
            onClick={() => setAskZone(true)}
          >
            套用到下方 {filtered.length} 人
          </button>
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            先用搜尋或篩選縮小範圍再套用；哪個分區能抽哪些獎項，請到「分區設定」。
          </span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>工號</th>
                <th>姓名</th>
                <th>部門</th>
                <th>分區</th>
                <th>狀態</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty">
                    {people.length ? '沒有符合的名單' : '還沒有名單，先在上方匯入吧'}
                  </td>
                </tr>
              )}
              {filtered.slice(0, 500).map((p) => {
                const won = winners.has(p.id)
                return (
                  <tr key={p.id}>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{p.id}</td>
                    <td>{p.name}</td>
                    <td style={{ color: 'var(--muted)' }}>{p.dept || '—'}</td>
                    <td>
                      {namedZones.length === 0 ? '—' : (
                        <span className="zone-chips">
                          {zonesOf(p).map((z) => (
                            <button
                              key={z}
                              type="button"
                              className="chip"
                              title={`將 ${p.name} 移出「${z}」`}
                              onClick={() => setPeopleZones(new Map([[p.id, editZones(p, z, 'remove')]]))}
                            >
                              {z} ×
                            </button>
                          ))}
                          {namedZones.some((z) => !inZone(p, z)) && (
                            <select
                              className="zone-select"
                              aria-label={`替 ${p.name} 加入分區`}
                              value=""
                              onChange={(e) => setPeopleZones(new Map([[p.id, editZones(p, e.target.value, 'add')]]))}
                            >
                              <option value="">＋</option>
                              {namedZones.filter((z) => !inZone(p, z)).map((z) => <option key={z} value={z}>{z}</option>)}
                            </select>
                          )}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={won ? 'badge' : 'badge badge-plain'}>
                        {won ? '已中獎' : '待抽獎'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const res = removePerson(p.id)
                          if (!res.ok) toastError(res.reason ?? '移除失敗')
                        }}
                      >
                        移除
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {filtered.length > 500 && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 10 }}>
            僅顯示前 500 條，請用搜尋縮小範圍。
          </p>
        )}
      </Section>

      <ConfirmDialog
        open={askZone}
        title={targetZone ? `${ZONE_EDIT_LABELS[zoneEdit]}「${targetZone}」？` : '取消所有分區？'}
        message={
          zoneEdit === 'add'
            ? `目前列表中的 ${filtered.length} 人會加入「${targetZone}」，原本的分區保留。`
            : zoneEdit === 'remove'
              ? `目前列表中的 ${filtered.length} 人會移出「${targetZone}」，其他分區保留。`
              : `目前列表中的 ${filtered.length} 人會${targetZone ? `只屬於「${targetZone}」` : '變成未分區'}，原本的分區全部取消。`
        }
        confirmText="確認變更"
        onConfirm={() => {
          const n = setPeopleZones(new Map(filtered.map((p) => [p.id, editZones(p, targetZone, zoneEdit)])))
          setAskZone(false)
          setZoneInput('')
          toast(n ? `已變更 ${n} 人的分區` : '分區沒有變更')
        }}
        onCancel={() => setAskZone(false)}
      />

      <ConfirmDialog
        open={askClear}
        danger
        title="清除未中獎名單？"
        message={`將刪除 ${people.length - winners.size} 位尚未中獎的人員，已中獎的 ${winners.size} 人會保留。此操作無法復原。`}
        confirmText="確認清除"
        onConfirm={() => {
          const n = clearPending()
          setAskClear(false)
          toast(`已清除 ${n} 位未中獎人員`)
        }}
        onCancel={() => setAskClear(false)}
      />
    </>
  )
}
