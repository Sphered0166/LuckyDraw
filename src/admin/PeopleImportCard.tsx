import { useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { parsePeople, readRows } from '../lib/csv'
import { listZones } from '../lib/zones'
import { useZoneRenamed } from './zoneRenamed'
import { COLUMN_LABELS, rosterColumns } from '../lib/roster'
import { BinaryFileError, ENCODING_LABELS, readTextFile } from '../lib/encoding'
import { leavingAfterImport, removableSamples, rosterBeforeImport, type ImportMode } from '../lib/sampleRoster'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

type ImportSummary = { added: number; merged: number; rezoned: number; removed: number; conflicts: string[]; ambiguous: string[] }

const sampleOf = (list: readonly string[]) => list.slice(0, 5).join('、') + (list.length > 5 ? ` 等 ${list.length} 筆` : '')

const SAMPLE_ROWS: Record<string, string>[] = [
  { name: '張三', dept: '研發部', id: '001', zone: '資深' },
  { name: '李四', dept: '市場部', id: '002', zone: '資深、主管' },
]

/** 匯入整份名單：欄位依「名單設定」勾選的項目 */
export function PeopleImportCard() {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const roster = useStore((s) => s.roster)
  const swapPeople = useStore((s) => s.swapPeople)
  const setPeopleZones = useStore((s) => s.setPeopleZones)

  const [raw, setRaw] = useState('')
  /** 匯入目標；空字串 = 不分區 */
  const [importZone, setImportZone] = useState('')
  const [replaceZones, setReplaceZones] = useState(false)
  useZoneRenamed((from, to) => setImportZone((current) => (current === from ? to : current)))
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  /** 目前名單怎麼處理；null = 還沒選，有示範資料就先移除 */
  const [modeChoice, setModeChoice] = useState<ImportMode | null>(null)
  const [askReplace, setAskReplace] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const samples = useMemo(() => removableSamples(people, records), [people, records])
  const replaceable = useMemo(() => rosterBeforeImport(people, records, 'replace').removed.length, [people, records])
  // 示範資料已經移除後，「先移除示範資料」不再適用
  const mode: ImportMode = (modeChoice === 'samples' && !samples.length ? null : modeChoice) ?? (samples.length ? 'samples' : 'keep')

  // 整份換掉時分區也以這份名單為準：留下來的得主如果也在新名單裡，不保留舊的分區
  const zonesFromFile = replaceZones || mode === 'replace'

  const zones = useMemo(() => listZones(people, prizes, roster.zones).filter(Boolean), [people, prizes, roster.zones])
  const columns = rosterColumns(roster)
  const labels = columns.map((c) => COLUMN_LABELS[c])
  // 選好的分區被刪掉時退回不分區
  const zone = zones.includes(importZone) ? importZone : ''
  const optional = labels.slice(1)
  const identity = roster.hasId
    ? `有工號比對工號，沒有工號比對姓名${roster.hasDept ? '與部門' : ''}`
    : `比對姓名${roster.hasDept ? '與部門' : ''}`

  /** 匯入前先給人看會讀成什麼：用空格間隔時，姓名與部門的分界可能和想的不同 */
  const preview = useMemo(() => (raw.trim() ? readRows(raw, { id: roster.hasId, dept: roster.hasDept }).rows : null), [raw, roster.hasId, roster.hasDept])

  const runImport = () => {
    const { base, removed } = rosterBeforeImport(people, records, mode)
    const result = parsePeople(raw, base, { zone, replaceZones: zonesFromFile, fields: { id: roster.hasId, dept: roster.hasDept }, knownZones: zones })
    if (!result.added && !result.merged && !result.conflicts.length && !result.ambiguous.length) {
      toastError('沒有解析到有效名單')
      return
    }
    const leaving = leavingAfterImport(removed, result)
    // 移除和加入當成一次變動：分兩次做，中途名單變空會把手動調過的本輪人數重設
    swapPeople(leaving.map((p) => p.id), result.people)
    setPeopleZones(result.zones)
    setRaw('')
    setModeChoice(null)
    setSummary({ added: result.added, merged: result.merged, rezoned: result.zones.size, removed: leaving.length, conflicts: result.conflicts, ambiguous: result.ambiguous })
  }

  const handleImport = () => {
    if (!raw.trim()) {
      toastError('請先貼上或匯入名單內容')
      return
    }
    if (mode === 'replace' && replaceable > 0) setAskReplace(true)
    else runImport()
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
      toast(`已讀入 ${file.name}（${label}${guessed ? ' · 自動識別' : ''}），確認後點「${mode === 'replace' ? '取代名單' : '新增名單'}」`)
    } catch (err) {
      if (err instanceof BinaryFileError) {
        toastError(`${err.format} 不是純文字，請在 Excel 裡「另存新檔 → CSV UTF-8 (逗號分隔)」後再匯入`)
        return
      }
      toastError('檔案讀取失敗，請換一個檔案重試')
    }
  }

  return (
    <Section
      title="匯入參與名單"
      sub={`${optional.length ? '每行一人' : '每行一人，也可以同一行用空格隔開多人'}：${labels.join(' ')}，用空格或逗號間隔${optional.length ? `（${optional.join('和')}可省略）` : ''}；要匯入分區請加表頭`}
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
        placeholder={[`${labels.join(',')},分區`, ...SAMPLE_ROWS.map((row) => [...columns.map((c) => row[c]), row.zone].join(','))].join('\n')}
      />
      {preview && (
        <div className="import-preview" role="status">
          <strong>讀到 {preview.length} 人</strong>
          {preview.slice(0, 3).map((row, i) => (
            <span key={i}>
              {columns.map((c) => `${COLUMN_LABELS[c]}：${row[c] || '—'}`).join('　')}
              {row.zones.length > 0 && `　分區：${row.zones.join('、')}`}
            </span>
          ))}
          {preview.length > 3 && <small>只列出前 3 位</small>}
        </div>
      )}
      <div className="row" style={{ marginBottom: 12 }}>
        <span style={{ fontSize: 13.5 }}>這份名單屬於</span>
        <select aria-label="匯入到哪個分區" value={zone} onChange={(e) => setImportZone(e.target.value)} style={{ maxWidth: 300 }}>
          <option value="">不分區（所有分區合併、去除重複）</option>
          {zones.map((z) => <option key={z} value={z}>分區：{z}</option>)}
        </select>
        {zones.length === 0 && (
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>要分區請先在上方「名單設定」新增</span>
        )}
        <label className="prize-effect-toggle" title="例如新人升為資深，不想再保留原本的「新人」分區時使用">
          <input type="checkbox" checked={zonesFromFile} disabled={mode === 'replace'} onChange={(e) => setReplaceZones(e.target.checked)} />
          已在名單中的人，用這次的分區取代原本的
        </label>
      </div>
      {people.length > 0 && (
        <div className="row" style={{ marginBottom: 12 }}>
          <span style={{ fontSize: 13.5 }}>目前名單裡的人</span>
          <select
            aria-label="匯入時怎麼處理目前的名單"
            value={mode}
            onChange={(e) => setModeChoice(e.target.value as ImportMode)}
            style={{ maxWidth: 340 }}
          >
            <option value="keep">保留，新的人加在後面</option>
            {samples.length > 0 && <option value="samples">先移除 {samples.length} 位示範資料</option>}
            <option value="replace">全部換成這份名單（已中獎的人保留）</option>
          </select>
          {mode === 'samples' && (
            <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>示範資料只是讓你試用，留著會被抽到</span>
          )}
        </div>
      )}
      <div className="row">
        <button type="button" className="btn btn-primary" onClick={handleImport}>
          {mode === 'replace' ? '取代名單' : '新增名單'}
        </button>
        <span className="hint" style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
          自動識別 UTF-8 / Big5 / GBK / UTF-16 編碼，Excel 另存為 CSV 可直接匯入；支援空格 / 逗號 / 全形逗號 /
          Tab 分隔，帶表頭會自動識別列順序；姓名或部門本身有空格時請用逗號分隔；同一人不會重複加入：{identity}。
          檔案有「分區」欄時一併匯入，多個分區用「、」隔開，新的分區會自動加進分區清單；和已有分區只差大小寫或全半形的，算同一個分區。
        </span>
      </div>
      {summary && (
        <div className="notice" role="status" style={{ marginTop: 14 }}>
          <span>✦</span>
          <div>
            <strong>
              {summary.removed > 0 && `移除原本的 ${summary.removed} 人，`}
              新增 {summary.added} 人，合併重複 {summary.merged} 筆，更新 {summary.rezoned} 人的分區
            </strong>
            {summary.conflicts.length > 0 && (
              <div className="gift-warn">
                工號相同但姓名不同，未匯入，請確認後修正檔案：{sampleOf(summary.conflicts)}
              </div>
            )}
            {summary.ambiguous.length > 0 && (
              <div className="gift-warn">
                名單中有多位同名{roster.hasDept ? '同部門' : ''}的人，這些列{roster.hasId ? '沒有工號' : ''}無法判斷是誰，未匯入
                {roster.hasId ? '，請補上工號' : '，請改用「單筆新增」或在姓名後加註區分'}：{sampleOf(summary.ambiguous)}
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={askReplace}
        danger
        title="用這份名單取代目前的名單？"
        message={`目前名單中的 ${replaceable} 人會先移除${people.length > replaceable ? `（已中獎的 ${people.length - replaceable} 人保留）` : ''}，再匯入這份名單；分區也以這份名單為準。此操作無法復原，建議先在「名單總覽」匯出名單。`}
        confirmText="取代名單"
        onConfirm={() => {
          setAskReplace(false)
          runImport()
        }}
        onCancel={() => setAskReplace(false)}
      />
    </Section>
  )
}
