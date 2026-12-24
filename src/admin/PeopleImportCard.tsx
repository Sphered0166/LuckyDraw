import { useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { parsePeople } from '../lib/csv'
import { listZones } from '../lib/zones'
import { useZoneRenamed } from './zoneRenamed'
import { COLUMN_LABELS, rosterColumns } from '../lib/roster'
import { BinaryFileError, ENCODING_LABELS, readTextFile } from '../lib/encoding'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'

type ImportSummary = { added: number; merged: number; rezoned: number; conflicts: string[]; ambiguous: string[] }

const sampleOf = (list: readonly string[]) => list.slice(0, 5).join('、') + (list.length > 5 ? ` 等 ${list.length} 筆` : '')

const SAMPLE_ROWS: Record<string, string>[] = [
  { name: '張三', dept: '研發部', id: '001', zone: '資深' },
  { name: '李四', dept: '市場部', id: '002', zone: '資深、主管' },
]

/** 匯入整份名單：欄位依「名單設定」勾選的項目 */
export function PeopleImportCard() {
  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const roster = useStore((s) => s.roster)
  const addPeople = useStore((s) => s.addPeople)
  const setPeopleZones = useStore((s) => s.setPeopleZones)

  const [raw, setRaw] = useState('')
  /** 匯入目標；空字串 = 不分區 */
  const [importZone, setImportZone] = useState('')
  const [replaceZones, setReplaceZones] = useState(false)
  useZoneRenamed((from, to) => setImportZone((current) => (current === from ? to : current)))
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const zones = useMemo(() => listZones(people, prizes, roster.zones).filter(Boolean), [people, prizes, roster.zones])
  const columns = rosterColumns(roster)
  const labels = columns.map((c) => COLUMN_LABELS[c])
  // 選好的分區被刪掉時退回不分區
  const zone = zones.includes(importZone) ? importZone : ''
  const optional = labels.slice(1)
  const identity = roster.hasId
    ? `有工號比對工號，沒有工號比對姓名${roster.hasDept ? '與部門' : ''}`
    : `比對姓名${roster.hasDept ? '與部門' : ''}`

  const handleImport = () => {
    if (!raw.trim()) {
      toastError('請先貼上或匯入名單內容')
      return
    }
    const result = parsePeople(raw, people, { zone, replaceZones, fields: { id: roster.hasId, dept: roster.hasDept } })
    if (!result.added && !result.merged && !result.conflicts.length && !result.ambiguous.length) {
      toastError('沒有解析到有效名單')
      return
    }
    addPeople(result.people)
    setPeopleZones(result.zones)
    setRaw('')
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

  return (
    <Section
      title="匯入參與名單"
      sub={`每行一人：${labels.join(',')}${optional.length ? `（${optional.join('和')}可省略）` : ''}；要匯入分區請加表頭`}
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
          Tab 分隔，帶表頭會自動識別列順序；同一人不會重複加入：{identity}。
          檔案有「分區」欄時一併匯入，多個分區用「、」隔開，新的分區會自動加進分區清單。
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
                名單中有多位同名{roster.hasDept ? '同部門' : ''}的人，這些列{roster.hasId ? '沒有工號' : ''}無法判斷是誰，未匯入
                {roster.hasId ? '，請補上工號' : '，請改用「單筆新增」或在姓名後加註區分'}：{sampleOf(summary.ambiguous)}
              </div>
            )}
          </div>
        </div>
      )}
    </Section>
  )
}
