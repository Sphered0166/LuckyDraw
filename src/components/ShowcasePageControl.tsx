import { useLive } from '../store/live'

/**
 * 控制台與手機上的「得主名單翻頁」：大螢幕的全螢幕名單分成好幾頁時才出現，
 * 顯示現在翻到第幾頁、這一頁是哪些部門，並可以請大螢幕翻上一頁／下一頁。
 */
export function ShowcasePageControl({ variant }: { variant: 'admin' | 'remote' }) {
  const showcase = useLive((s) => s.showcase)
  const stageOnline = useLive((s) => s.peers.some((p) => p.role === 'stage'))
  const sendCmd = useLive((s) => s.sendCmd)
  if (!showcase || !stageOnline) return null

  const { page, pages, label } = showcase
  const turn = (delta: -1 | 1) => sendCmd({ kind: 'showcasePage', delta })
  const where = `大螢幕得主名單 第 ${page + 1} / ${pages} 頁`

  if (variant === 'remote') {
    return (
      <>
        <div className="remote-now-label">{where}</div>
        {label && <div className="remote-now-sub">{label}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, margin: '8px 0 12px' }}>
          <button type="button" className="remote-big-btn" disabled={page <= 0} onClick={() => turn(-1)}>
            <span>‹ 上一頁</span>
          </button>
          <button type="button" className="remote-big-btn" disabled={page >= pages - 1} onClick={() => turn(1)}>
            <span>下一頁 ›</span>
          </button>
        </div>
      </>
    )
  }

  return (
    <div className="row" style={{ marginTop: 12, alignItems: 'center' }}>
      <span style={{ fontSize: 13 }}>
        {where}
        {label && <b style={{ color: 'var(--gold)', marginLeft: 8 }}>{label}</b>}
      </span>
      <button type="button" className="btn btn-outline btn-sm" style={{ marginLeft: 'auto' }} disabled={page <= 0} onClick={() => turn(-1)}>
        ‹ 上一頁
      </button>
      <button type="button" className="btn btn-primary btn-sm" disabled={page >= pages - 1} onClick={() => turn(1)}>
        下一頁 ›
      </button>
    </div>
  )
}
