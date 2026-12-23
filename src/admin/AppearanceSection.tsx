import { useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { BACKGROUND_PRESETS, getPreset } from '../lib/theme'
import { saveAsset, removeAsset, humanSize } from '../lib/assets'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { toast, toastError } from '../components/Toast'
import { Section, Slider, Switch } from './ui'

export function AppearanceSection() {
  const copy = useStore((s) => s.copy)
  const background = useStore((s) => s.background)
  const setCopy = useStore((s) => s.setCopy)
  const updateBackground = useStore((s) => s.updateBackground)

  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const imageUrl = useAssetUrl(background.imageAssetId)

  const handleUpload = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toastError('請選擇圖片檔案（jpg / png / webp）')
      return
    }
    if (file.size > 12 * 1024 * 1024) {
      toastError('背景圖建議不超過 12MB，否則大螢幕載入會卡')
      return
    }
    setBusy(true)
    try {
      const saved = await saveAsset(file)
      if (!saved) {
        toastError('圖片儲存失敗，請重試')
        return
      }
      if (background.imageAssetId) void removeAsset(background.imageAssetId)
      updateBackground({
        imageAssetId: saved.id,
        imageName: `${file.name} · ${humanSize(saved.size)}`,
      })
      toast('背景圖已儲存')
    } finally {
      setBusy(false)
    }
  }

  const preset = getPreset(background.presetId)

  return (
    <>
      <Section title="大螢幕文案" sub="TEXT">
        <div className="form-grid">
          <label className="field">
            <span>主標題</span>
            <input
              type="text"
              maxLength={40}
              value={copy.title}
              onChange={(e) => setCopy({ title: e.target.value })}
            />
          </label>
          <label className="field">
            <span>副標題</span>
            <input
              type="text"
              maxLength={50}
              value={copy.subtitle}
              onChange={(e) => setCopy({ subtitle: e.target.value })}
            />
          </label>
          <label className="field">
            <span>頂部小字</span>
            <input
              type="text"
              maxLength={30}
              value={copy.kicker}
              onChange={(e) => setCopy({ kicker: e.target.value })}
            />
          </label>
          <label className="field">
            <span>年份</span>
            <input
              type="text"
              maxLength={8}
              value={copy.year}
              onChange={(e) => setCopy({ year: e.target.value })}
            />
          </label>
          <label className="field">
            <span>舞台底部標語</span>
            <input
              type="text"
              maxLength={60}
              value={copy.arenaBottom}
              onChange={(e) => setCopy({ arenaBottom: e.target.value })}
            />
          </label>
          <label className="field">
            <span>頁尾寄語</span>
            <input
              type="text"
              maxLength={50}
              value={copy.footerNote}
              onChange={(e) => setCopy({ footerNote: e.target.value })}
            />
          </label>
        </div>
      </Section>

      <Section title="背景主題" sub="THEME">
        <div className="preset-grid">
          {BACKGROUND_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`preset${p.id === background.presetId ? ' active' : ''}`}
              onClick={() => updateBackground({ presetId: p.id })}
            >
              <span
                className="swatch"
                style={{ background: `${p.glow}, ${p.base}`, backgroundColor: p.base }}
              />
              <span className="name">{p.name}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="自訂背景圖" sub="BACKGROUND IMAGE">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleUpload(e.target.files?.[0])
            e.target.value = ''
          }}
        />

        <div className="asset-row">
          <span
            style={{
              width: 54,
              height: 34,
              borderRadius: 6,
              border: '1px solid var(--line)',
              background: imageUrl ? `center/cover url("${imageUrl}")` : preset.base,
              flex: 'none',
            }}
          />
          <div className="file-meta">
            {background.imageAssetId ? (
              <>
                <strong>{background.imageName || '已上傳的背景圖'}</strong>
                <small>會疊加在主題之上，並保留金色光暈</small>
              </>
            ) : (
              <>
                <strong style={{ color: 'var(--muted)' }}>未使用自訂背景圖</strong>
                <small>推薦 1920×1080 及以上的橫版圖片</small>
              </>
            )}
          </div>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '上傳中…' : '選擇圖片'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!background.imageAssetId}
            onClick={() => {
              if (background.imageAssetId) void removeAsset(background.imageAssetId)
              updateBackground({ imageAssetId: null, imageName: '' })
              toast('背景圖已移除')
            }}
          >
            移除
          </button>
        </div>

        <div className="form-grid" style={{ marginTop: 18 }}>
          <div className="field">
            <span>圖片不透明度</span>
            <Slider
              value={background.imageOpacity}
              min={10}
              max={100}
              onChange={(v) => updateBackground({ imageOpacity: v })}
              format={(v) => `${v}%`}
            />
          </div>
          <div className="field">
            <span>圖片模糊</span>
            <Slider
              value={background.imageBlur}
              min={0}
              max={20}
              onChange={(v) => updateBackground({ imageBlur: v })}
              format={(v) => `${v}px`}
            />
          </div>
          <div className="field">
            <span>整體壓暗</span>
            <Slider
              value={background.dim}
              min={0}
              max={90}
              onChange={(v) => updateBackground({ dim: v })}
              format={(v) => `${v}%`}
            />
            <span className="hint">壓暗一點能讓金色名字更突出，投影機環境建議 30% 左右</span>
          </div>
        </div>

        <div className="row" style={{ marginTop: 4 }}>
          <Switch
            checked={background.spotlight}
            onChange={(v) => updateBackground({ spotlight: v })}
            label="舞台中央聚光"
          />
        </div>
      </Section>
    </>
  )
}
