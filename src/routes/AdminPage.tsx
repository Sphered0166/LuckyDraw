import { useEffect } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useStore, roundCount, winnerIds } from '../store/useStore'
import { useLive } from '../store/live'
import { useUpdater } from '../store/updater'
import { useStorage } from '../lib/persist'
import { useRelaySync } from '../store/relay'
import { usePool } from '../hooks/useLottery'
import { OverviewSection } from '../admin/OverviewSection'
import { UpdateBanner } from '../admin/UpdateCard'
import { ConsoleSection } from '../admin/ConsoleSection'
import { PeopleSection } from '../admin/PeopleSection'
import { PrizesSection } from '../admin/PrizesSection'
import { ZonesSection } from '../admin/ZonesSection'
import { DrawSection } from '../admin/DrawSection'
import { AppearanceSection } from '../admin/AppearanceSection'
import { AudioSection } from '../admin/AudioSection'
import { RecordsSection } from '../admin/RecordsSection'
import { RelaySection } from '../admin/RelaySection'
import { FlowSection } from '../admin/FlowSection'
import { RemoteSection } from '../admin/RemoteSection'

type NavItem = {
  key: string
  icon: string
  label: string
  desc: string
}

const NAV: NavItem[] = [
  { key: 'overview', icon: '◈', label: '概覽', desc: '活動整體進度與快速入口' },
  { key: 'console', icon: '▶', label: '抽獎控制台', desc: '遠端控制大螢幕抽獎、切換獎項與試聽音效' },
  { key: 'relay', icon: '⇄', label: '接力抽獎', desc: '一位一位上台，由本人抽出自己的獎品' },
  { key: 'flow', icon: '▦', label: '流程編排', desc: '安排抽獎順序、抽法與 PPT，並控制大螢幕' },
  { key: 'remote', icon: '◉', label: '手機遙控', desc: '手機掃碼連線，遠端控制流程、PPT 與抽獎' },
  { key: 'people', icon: '▤', label: '名單管理', desc: '匯入、檢索與維護參與抽獎的人員名單' },
  { key: 'prizes', icon: '♔', label: '獎項設定', desc: '獎項名稱、獎品內容與數量；設定好會自動排進流程' },
  { key: 'zones', icon: '▧', label: '分區設定', desc: '設定哪些名單分區可以抽哪些獎項' },
  { key: 'draw', icon: '⚙', label: '抽獎規則', desc: '滾動速度、自動停止、每輪人數上限、重複中獎與特效開關' },
  { key: 'appearance', icon: '◐', label: '大螢幕外觀', desc: '大螢幕文案、背景主題與自訂背景圖' },
  { key: 'audio', icon: '♫', label: '聲音設定', desc: '背景音樂與抽獎音效' },
  { key: 'records', icon: '✓', label: '中獎記錄', desc: '檢視、篩選與匯出中獎名單' },
]

const DEFAULT_SECTION = 'overview'

export default function AdminPage() {
  const { section } = useParams<{ section: string }>()
  const navigate = useNavigate()

  const init = useLive((s) => s.init)
  useEffect(() => init('admin'), [init])
  useRelaySync()

  const initUpdater = useUpdater((s) => s.init)
  const updaterInfo = useUpdater((s) => s.info)
  useEffect(() => initUpdater(), [initUpdater])

  const peers = useLive((s) => s.peers)
  const phase = useLive((s) => s.snapshot.phase)

  const storageMode = useStorage((s) => s.mode)
  const saving = useStorage((s) => s.saving)
  const saveError = useStorage((s) => s.error)

  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const pool = usePool(null)
  const winners = winnerIds(records)
  const rounds = roundCount(records)

  const active = NAV.find((n) => n.key === section) ?? NAV[0]

  useEffect(() => {
    if (section && !NAV.some((n) => n.key === section)) navigate(`/admin/${DEFAULT_SECTION}`, { replace: true })
  }, [section, navigate])

  const remoteCount = peers.filter((p) => p.role === 'remote').length

  const counts: Record<string, number> = {
    people: people.length,
    prizes: prizes.length,
    records: records.length,
    ...(remoteCount > 0 ? { remote: remoteCount } : {}),
  }

  const stageOnline = peers.some((p) => p.role === 'stage')

  const openUpdateSection = () => {
    navigate('/admin/overview')
    setTimeout(() => {
      document.getElementById('admin-update-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
  }

  const renderSection = () => {
    switch (active.key) {
      case 'console':
        return <ConsoleSection />
      case 'relay':
        return <RelaySection />
      case 'flow':
        return <FlowSection />
      case 'remote':
        return <RemoteSection />
      case 'people':
        return <PeopleSection />
      case 'prizes':
        return <PrizesSection />
      case 'zones':
        return <ZonesSection />
      case 'draw':
        return <DrawSection />
      case 'appearance':
        return <AppearanceSection />
      case 'audio':
        return <AudioSection />
      case 'records':
        return <RecordsSection />
      default:
        return <OverviewSection go={(key) => navigate(`/admin/${key}`)} />
    }
  }

  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <div className="admin-side-brand">
          <span className="brand-icon">✦</span>
          <span>
            LUCKY NIGHT
            <small>年會抽獎 · 管理端</small>
          </span>
        </div>

        <nav className="admin-nav">
          {NAV.map((item) => (
            <button
              key={item.key}
              type="button"
              className={item.key === active.key ? 'active' : ''}
              onClick={() => navigate(`/admin/${item.key}`)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.label}</span>
              {counts[item.key] !== undefined && <span className="nav-count">{counts[item.key]}</span>}
            </button>
          ))}
        </nav>

        <div className="admin-side-foot">
          <div className="live-line">
            <i className={`link-dot${stageOnline ? ' online' : ''}`} />
            大螢幕{stageOnline ? '已連線' : '未連線'}
            {phase !== 'idle' && <span style={{ color: 'var(--gold)' }}>· {phase === 'rolling' ? '抽獎中' : '已揭曉'}</span>}
          </div>
          {remoteCount > 0 && (
            <div className="live-line">
              <i className="link-dot online" />
              手機遙控 {remoteCount} 台線上
            </div>
          )}
          <div className="live-line">
            <i className={`link-dot${saveError ? '' : ' online'}`} />
            {saveError ? (
              <span style={{ color: '#ffabba' }}>儲存失敗</span>
            ) : saving ? (
              '儲存中…'
            ) : storageMode === 'json' ? (
              '資料存於 data/*.json'
            ) : (
              '資料存於瀏覽器本地'
            )}
          </div>
          參與 {people.length} 人 · 可抽 {pool.length} 人
          <br />
          已中獎 {winners.size} 人 · {rounds} 輪
          {updaterInfo && (
            <div className="side-version-row">
              <span>版本 v{updaterInfo.currentVersion}</span>
              {(updaterInfo.status === 'available' || updaterInfo.status === 'downloaded') && (
                <button
                  type="button"
                  className="side-update-pill"
                  onClick={openUpdateSection}
                >
                  {updaterInfo.status === 'downloaded' ? '已就緒' : `v${updaterInfo.latestVersion}`}
                </button>
              )}
              {updaterInfo.status === 'downloading' && (
                <button
                  type="button"
                  className="side-update-pill"
                  onClick={openUpdateSection}
                >
                  下載 {Math.round(updaterInfo.progress?.percent ?? 0)}%
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div>
            <h1>{active.label}</h1>
            <p>{active.desc}</p>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => navigate('/admin/remote')}
            >
              ◉ 手機遙控
            </button>
            <Link className="btn btn-outline" to="/stage" target="_blank" rel="noreferrer">
              ⛶ 開啟大螢幕
            </Link>
          </div>
        </header>

        <div className="admin-body">
          <UpdateBanner onViewDetails={openUpdateSection} />
          {renderSection()}
        </div>
      </div>
    </div>
  )
}
