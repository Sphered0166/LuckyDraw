import { useMemo, useState } from 'react'
import { useStore, winnerIds } from '../store/useStore'
import { peopleToCsv, saveCsv } from '../lib/csv'
import { activeZoneFilter, editZones, inZone, listZones, suspectedDuplicates, zoneLabel, type ZoneEdit } from '../lib/zones'
import { isSamplePerson } from '../lib/sampleRoster'
import { addDemoPeople, removeDemoPeople, removeListedPeople, removeOnePerson, type PageTools } from '../lib/peopleActions'
import { requestVoid } from '../lib/voidRequest'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog, askConfirm } from '../components/ConfirmDialog'
import { Section } from './ui'
import { RosterSetupCard } from './RosterSetupCard'
import { useZoneRenamed } from './zoneRenamed'
import { PeopleImportCard } from './PeopleImportCard'
import { PersonAddCard } from './PersonAddCard'
import { PersonEditDialog } from './PersonEditDialog'

const PAGE: PageTools = { ask: askConfirm, info: toast, error: toastError }

const ZONE_EDIT_LABELS: Record<ZoneEdit, string> = { add: '加入分區', only: '改成只屬於', remove: '移出分區' }

/** 名單一次最多顯示幾列，其餘請用搜尋縮小範圍 */
const MAX_ROWS = 500

export function PeopleSection() {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const roster = useStore((s) => s.roster)
  const setPeopleZones = useStore((s) => s.setPeopleZones)
  const removePerson = useStore((s) => s.removePerson)
  const removePeople = useStore((s) => s.removePeople)
  const clearPending = useStore((s) => s.clearPending)
  const loadDemo = useStore((s) => s.loadDemo)

  const [query, setQuery] = useState('')
  const [askClear, setAskClear] = useState(false)
  /** null = 不依分區篩選；空字串 = 只看未分區 */
  const [zoneFilter, setZoneFilter] = useState<string | null>(null)
  const [zoneInput, setZoneInput] = useState('')
  const [askZone, setAskZone] = useState(false)
  const [zoneEdit, setZoneEdit] = useState<ZoneEdit>('add')
  const [onlySuspects, setOnlySuspects] = useState(false)
  /** 正在修改資料的人（工號） */
  const [editingId, setEditingId] = useState<string | null>(null)

  // 分區改名後篩選與批次變更選的分區跟著換，不會悄悄變回「全部」而套用到整份名單
  useZoneRenamed((from, to) => {
    setZoneFilter((current) => (current === from ? to : current))
    setZoneInput((current) => (current === from ? to : current))
  })

  const winners = useMemo(() => winnerIds(records), [records])
  const sampleCount = useMemo(() => people.filter(isSamplePerson).length, [people])
  const [removingDemo, setRemovingDemo] = useState(false)

  const suspects = useMemo(() => suspectedDuplicates(people, roster.hasDept), [people, roster.hasDept])
  const showSuspects = onlySuspects && suspects.size > 0

  const zones = useMemo(() => listZones(people, prizes, roster.zones), [people, prizes, roster.zones])
  const namedZones = zones.filter(Boolean)
  // 篩選或批次變更選的分區被刪掉時，當作沒選
  const activeFilter = activeZoneFilter(zoneFilter, zones)
  const targetZone = namedZones.includes(zoneInput) ? zoneInput : ''

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const text = (p: (typeof people)[number]) => `${p.name}${roster.hasDept ? p.dept : ''}${roster.hasId ? p.id : ''}`
    return people.filter(
      (p) =>
        (activeFilter === null || inZone(p, activeFilter)) &&
        (!showSuspects || suspects.has(p.id)) &&
        (!q || text(p).toLowerCase().includes(q)),
    )
  }, [people, query, activeFilter, showSuspects, suspects, roster.hasDept, roster.hasId])

  const canEditZone = filtered.length > 0 && (targetZone !== '' || zoneEdit === 'only')
  const narrowed = Boolean(query.trim()) || activeFilter !== null || showSuspects
  const removable = useMemo(() => filtered.filter((p) => !winners.has(p.id)), [filtered, winners])
  // 別的視窗可能已經把他移除：對話框只在人還在名單上時顯示
  const editing = editingId === null ? undefined : people.find((p) => p.id === editingId)

  // 這幾個按鈕的確認與擋下的規則在 lib/peopleActions（有自動化測試）
  const addDemo = () => addDemoPeople(people.length, () => loadDemo(false), PAGE)
  const removeDemo = async () => {
    setRemovingDemo(true)
    try {
      await removeDemoPeople({ people, records, removePeople, voidWins: (ids) => requestVoid(ids, { removePeople: true }) }, PAGE)
    } finally {
      setRemovingDemo(false)
    }
  }
  const removeOne = (p: (typeof people)[number]) => removeOnePerson(p, { roster, won: winners.has(p.id), remove: removePerson }, PAGE)
  const removeListed = () => removeListedPeople(filtered, winners, removePeople, PAGE)
  const searchFields = ['姓名', roster.hasDept && '部門', roster.hasId && '工號'].filter(Boolean).join(' / ')
  const columnCount = 4 + (roster.hasId ? 1 : 0) + (roster.hasDept ? 1 : 0)
  const sameAs = roster.hasDept ? '姓名與部門相同' : '姓名相同'

  return (
    <>
      {sampleCount > 0 && (
        <div className="notice" role="status">
          <span>✦</span>
          <div>
            <strong>名單裡有 {sampleCount} 位示範資料。</strong>
            它們只是讓你試用，正式抽獎前請移除，否則會被抽到；在下方匯入正式名單時也可以一併移除。
            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ marginLeft: 8 }}
              disabled={removingDemo}
              onClick={() => void removeDemo()}
            >
              刪除示範名單
            </button>
          </div>
        </div>
      )}
      <RosterSetupCard />
      <PeopleImportCard />
      <PersonAddCard />

      <Section
        title="名單總覽"
        sub={`共 ${people.length} 人 · 待抽獎 ${people.length - winners.size} 人 · 已中獎 ${winners.size} 人`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void addDemo()}
            >
              ✦ 載入示範名單
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!sampleCount || removingDemo}
              title={sampleCount ? '只刪除示範資料，正式名單不受影響' : '名單裡沒有示範資料'}
              onClick={() => void removeDemo()}
            >
              ✕ 刪除示範名單{sampleCount > 0 && `（${sampleCount} 位）`}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => saveCsv(peopleToCsv(people, roster), '參與名單.csv')}
            >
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
            placeholder={`搜尋${searchFields}`}
            style={{ maxWidth: 320 }}
          />
          {namedZones.length > 0 && (
            <select
              aria-label="依分區篩選"
              value={activeFilter === null ? 'all' : `z:${activeFilter}`}
              onChange={(e) => setZoneFilter(e.target.value === 'all' ? null : e.target.value.slice(2))}
              style={{ maxWidth: 180 }}
            >
              <option value="all">全部分區</option>
              {zones.map((z) => (
                <option key={z} value={`z:${z}`}>{zoneLabel(z)}</option>
              ))}
              {!zones.includes('') && <option value="z:">{zoneLabel('')}</option>}
            </select>
          )}
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            {narrowed ? `符合 ${filtered.length} 條` : `共 ${people.length} 條`}
          </span>
          {narrowed && removable.length > 0 && (
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void removeListed()}>
              移除下方 {removable.length} 人
            </button>
          )}
        </div>

        {suspects.size > 0 && (
          <div className="row" style={{ marginBottom: 14 }}>
            <span className="gift-warn">
              有 {suspects.size} 筆{sameAs}{roster.hasId ? '、工號不同' : ''}。若是同一人，他的中獎機會會變多，請移除多餘的那筆。
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setOnlySuspects(!onlySuspects)}>
              {showSuspects ? '顯示全部' : '只看這些'}
            </button>
          </div>
        )}

        {namedZones.length > 0 && (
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
            <select
              aria-label="分區名稱"
              value={targetZone}
              onChange={(e) => setZoneInput(e.target.value)}
              style={{ maxWidth: 200 }}
            >
              <option value="">{zoneEdit === 'only' ? '未分區（取消所有分區）' : '選擇分區…'}</option>
              {namedZones.map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!canEditZone}
              onClick={() => setAskZone(true)}
            >
              套用到下方 {filtered.length} 人
            </button>
            <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
              一次改很多人：先用搜尋或篩選縮小範圍再套用。只改一個人，直接點那一列的分區。
            </span>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {roster.hasId && <th>工號</th>}
                <th>姓名</th>
                {roster.hasDept && <th>部門</th>}
                <th>分區{namedZones.length > 1 && <small className="th-note">可複選</small>}</th>
                <th>狀態</th>
                <th style={{ width: 130 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={columnCount} className="empty">
                    {people.length ? '沒有符合的名單' : '還沒有名單，先在上方匯入或單筆新增吧'}
                  </td>
                </tr>
              )}
              {filtered.slice(0, MAX_ROWS).map((p) => {
                const won = winners.has(p.id)
                return (
                  <tr key={p.id}>
                    {roster.hasId && <td style={{ fontVariantNumeric: 'tabular-nums' }}>{p.id}</td>}
                    <td>{p.name}</td>
                    {roster.hasDept && <td style={{ color: 'var(--muted)' }}>{p.dept || '—'}</td>}
                    <td>
                      {namedZones.length === 0 ? '—' : (
                        <span className="zone-chips">
                          {namedZones.map((z) => {
                            const on = inZone(p, z)
                            return (
                              <button
                                key={z}
                                type="button"
                                className={on ? 'chip on' : 'chip'}
                                aria-pressed={on}
                                title={on ? `將 ${p.name} 移出「${z}」` : `將 ${p.name} 加入「${z}」`}
                                onClick={() => setPeopleZones(new Map([[p.id, editZones(p, z, on ? 'remove' : 'add')]]))}
                              >
                                {z}
                              </button>
                            )
                          })}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={won ? 'badge' : 'badge badge-plain'}>
                        {won ? '已中獎' : '待抽獎'}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`修改 ${p.name} 的資料`} onClick={() => setEditingId(p.id)}>
                        修改
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`移除 ${p.name}`} onClick={() => void removeOne(p)}>
                        移除
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {filtered.length > MAX_ROWS && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 10 }}>
            僅顯示前 {MAX_ROWS} 條，請用搜尋縮小範圍。
          </p>
        )}
      </Section>

      {editing && (
        <PersonEditDialog key={editing.id} person={editing} hasWon={winners.has(editing.id)} onClose={() => setEditingId(null)} />
      )}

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
