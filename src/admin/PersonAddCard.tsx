import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useStore } from '../store/useStore'
import { listZones } from '../lib/zones'
import { renamedZones } from '../lib/roster'
import { useZoneRenamed } from './zoneRenamed'
import { MAX_DEPT_LENGTH, MAX_ID_LENGTH, MAX_NAME_LENGTH } from '../lib/roster'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'

/** 單筆新增：臨時多一位，不必為了一個人再準備檔案 */
export function PersonAddCard() {
  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const roster = useStore((s) => s.roster)
  const addPerson = useStore((s) => s.addPerson)

  const [name, setName] = useState('')
  const [dept, setDept] = useState('')
  const [id, setId] = useState('')
  const [picked, setPicked] = useState<readonly string[]>([])
  useZoneRenamed((from, to) => setPicked((current) => renamedZones(current, from, to)))
  const nameRef = useRef<HTMLInputElement>(null)

  const zones = useMemo(() => listZones(people, prizes, roster.zones).filter(Boolean), [people, prizes, roster.zones])
  const depts = useMemo(() => [...new Set(people.map((p) => p.dept).filter(Boolean))].slice(0, 200), [people])

  const toggle = (zone: string) =>
    setPicked((current) => (current.includes(zone) ? current.filter((z) => z !== zone) : [...current, zone]))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    // 分區可能剛被刪掉：只送出還存在的
    const res = addPerson({ name, dept, id, zones: picked.filter((z) => zones.includes(z)) })
    if (!res.ok) {
      toastError(res.reason)
      return
    }
    toast(`已加入「${res.person.name}」`)
    // 部門與分區留著：連續加同一組人時不用重選
    setName('')
    setId('')
    nameRef.current?.focus()
  }

  return (
    <Section title="單筆新增" sub="臨時多一位時直接加入，不用再準備檔案">
      <form onSubmit={submit}>
        <div className="row" style={{ marginBottom: 12 }}>
          <input
            ref={nameRef}
            type="text"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            onChange={(e) => setName(e.target.value)}
            placeholder="姓名"
            aria-label="姓名"
            style={{ maxWidth: 200 }}
          />
          {roster.hasDept && (
            <>
              <input
                type="text"
                list="person-add-depts"
                value={dept}
                maxLength={MAX_DEPT_LENGTH}
                onChange={(e) => setDept(e.target.value)}
                placeholder="部門（可留空）"
                aria-label="部門"
                style={{ maxWidth: 200 }}
              />
              <datalist id="person-add-depts">
                {depts.map((d) => <option key={d} value={d} />)}
              </datalist>
            </>
          )}
          {roster.hasId && (
            <input
              type="text"
              value={id}
              maxLength={MAX_ID_LENGTH}
              onChange={(e) => setId(e.target.value)}
              placeholder="工號（留空自動產生）"
              aria-label="工號"
              style={{ maxWidth: 200 }}
            />
          )}
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
            加入名單
          </button>
        </div>
        {zones.length > 0 && (
          <div className="row">
            <span style={{ fontSize: 13.5 }}>所屬分區</span>
            <span className="zone-chips">
              {zones.map((zone) => (
                <button
                  key={zone}
                  type="button"
                  className={picked.includes(zone) ? 'chip on' : 'chip'}
                  aria-pressed={picked.includes(zone)}
                  onClick={() => toggle(zone)}
                >
                  {zone}
                </button>
              ))}
            </span>
            <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>可複選；都不選就是未分區</span>
          </div>
        )}
      </form>
    </Section>
  )
}
