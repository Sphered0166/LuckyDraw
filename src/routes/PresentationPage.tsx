import { useEffect } from 'react'
import { useStore } from '../store/useStore'
import { activeFlowStep } from '../lib/flow'
import { reloadFromSource, useStorage } from '../lib/persist'
import { eventsUrl } from '../lib/api'
import { useAssetUrl } from '../hooks/useAssetUrl'

/** 圖片投影片和過場使用獨立放映視窗，抽獎大螢幕始終只顯示抽獎。 */
export default function PresentationPage() {
  const flow = useStore((s) => s.flow)
  const mode = useStorage((s) => s.mode)
  const step = activeFlowStep(flow)
  const url = useAssetUrl(step?.kind === 'slides' ? step.slideAssetIds[flow.slideIndex] ?? null : null)

  useEffect(() => {
    if (mode !== 'json' || typeof EventSource === 'undefined') return
    const source = new EventSource(eventsUrl())
    const onFlow = () => { void reloadFromSource() }
    source.addEventListener('flow-changed', onFlow)
    return () => { source.removeEventListener('flow-changed', onFlow); source.close() }
  }, [mode])

  return (
    <div className={`presentation-stage${step?.kind === 'interlude' ? ' interlude' : ''}`}>
      {step?.kind === 'slides'
        ? url ? <img className="presentation-image" src={url} alt={`${step.title} · 第 ${flow.slideIndex + 1} 頁`} />
          : <div className="presentation-loading">投影片載入中…</div>
        : step?.kind === 'interlude'
          ? <div className="presentation-interlude"><span>✦ LUCKY NIGHT ✦</span><h1>{step.title}</h1></div>
          : <div className="presentation-loading">等待流程編排選擇播放內容</div>}
    </div>
  )
}
