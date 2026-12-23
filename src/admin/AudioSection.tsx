import { useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { BgmPlayer, SFX_LABELS, playSfx } from '../lib/audio'
import { saveAsset, removeAsset, resolveAssetUrl, humanSize } from '../lib/assets'
import { toast, toastError } from '../components/Toast'
import { Section, Slider, Switch } from './ui'
import type { SfxKey } from '../store/types'

const SFX_ORDER: SfxKey[] = ['none', 'tick', 'chime', 'bell', 'drumroll', 'fanfare']

export function AudioSection() {
  const audio = useStore((s) => s.audio)
  const updateAudio = useStore((s) => s.updateAudio)

  const fileRef = useRef<HTMLInputElement>(null)
  const playerRef = useRef<BgmPlayer | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState(false)

  const getPlayer = () => {
    if (!playerRef.current) playerRef.current = new BgmPlayer()
    return playerRef.current
  }

  const stopPreview = () => {
    playerRef.current?.stop()
    setPreviewing(false)
  }

  const handleUpload = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('audio/')) {
      toastError('請選擇音訊檔案（mp3 / wav / m4a 等）')
      return
    }
    if (file.size > 30 * 1024 * 1024) {
      toastError('音訊檔案建議不超過 30MB')
      return
    }
    setBusy(true)
    try {
      const saved = await saveAsset(file)
      if (!saved) {
        toastError('音訊儲存失敗，請重試')
        return
      }
      if (audio.bgmAssetId) void removeAsset(audio.bgmAssetId)
      updateAudio({
        bgmAssetId: saved.id,
        bgmName: `${file.name} · ${humanSize(saved.size)}`,
        bgmEnabled: true,
      })
      toast('背景音樂已儲存，大螢幕會自動載入')
    } finally {
      setBusy(false)
    }
  }

  const handlePreview = async () => {
    if (previewing) {
      stopPreview()
      return
    }
    if (!audio.bgmAssetId) {
      toastError('請先上傳背景音樂')
      return
    }
    const url = await resolveAssetUrl(audio.bgmAssetId)
    if (!url) {
      toastError('音訊檔案已丟失，請重新上傳')
      return
    }
    const ok = await getPlayer().loadUrl(url, {
      volume: audio.bgmVolume,
      loop: audio.bgmLoop,
      play: true,
    })
    setPreviewing(ok)
    if (!ok) toastError('瀏覽器阻止了播放，請再點一次')
  }

  const removeBgm = () => {
    stopPreview()
    if (audio.bgmAssetId) void removeAsset(audio.bgmAssetId)
    updateAudio({ bgmAssetId: null, bgmName: '' })
    toast('背景音樂已移除')
  }

  return (
    <>
      <Section title="背景音樂" sub="BGM" actions={<Switch checked={audio.bgmEnabled} onChange={(v) => updateAudio({ bgmEnabled: v })} label="啟用" />}>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleUpload(e.target.files?.[0])
            e.target.value = ''
          }}
        />

        <div className="asset-row">
          <span style={{ fontSize: 20, color: 'var(--gold)' }}>♫</span>
          <div className="file-meta">
            {audio.bgmAssetId ? (
              <>
                <strong>{audio.bgmName || '已上傳的音訊'}</strong>
                <small>儲存在瀏覽器本地，大螢幕會自動讀取</small>
              </>
            ) : (
              <>
                <strong style={{ color: 'var(--muted)' }}>尚未上傳背景音樂</strong>
                <small>支援 mp3 / wav / m4a，建議 30MB 以內</small>
              </>
            )}
          </div>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '上傳中…' : '選擇音訊檔案'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handlePreview}
            disabled={!audio.bgmAssetId}
          >
            {previewing ? '■ 停止試聽' : '▶ 試聽'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={removeBgm}
            disabled={!audio.bgmAssetId}
          >
            移除
          </button>
        </div>

        <div className="form-grid" style={{ marginTop: 18 }}>
          <div className="field">
            <span>音量</span>
            <Slider
              value={Math.round(audio.bgmVolume * 100)}
              min={0}
              max={100}
              onChange={(v) => {
                updateAudio({ bgmVolume: v / 100 })
                playerRef.current?.setVolume(v / 100)
              }}
              format={(v) => `${v}%`}
            />
          </div>
        </div>

        <div className="row" style={{ gap: 26, marginTop: 4 }}>
          <Switch checked={audio.bgmLoop} onChange={(v) => updateAudio({ bgmLoop: v })} label="循環播放" />
          <Switch
            checked={audio.bgmAutoplay}
            onChange={(v) => updateAudio({ bgmAutoplay: v })}
            label="抽獎前自動播放待機音樂"
          />
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginTop: 12 }}>
          關閉後只透過大螢幕頂部按鈕或管理端手動播放。瀏覽器若攔截自動播放，大螢幕會提示點選開啟聲音。
        </p>
      </Section>

      <Section
        title="抽獎音效"
        sub="SFX"
        actions={<Switch checked={audio.sfxEnabled} onChange={(v) => updateAudio({ sfxEnabled: v })} label="啟用" />}
      >
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginBottom: 16 }}>
          內建音效由 Web Audio 即時合成，無需額外音訊檔案，點選即可試聽。
        </p>

        <label className="field">
          <span>滾動時的音效</span>
          <div className="sfx-grid">
            {SFX_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                className={`sfx-chip${audio.rollSfx === key ? ' active' : ''}`}
                onClick={() => {
                  updateAudio({ rollSfx: key })
                  if (key !== 'none' && audio.sfxEnabled) playSfx(key, audio.sfxVolume)
                }}
              >
                {SFX_LABELS[key]}
              </button>
            ))}
          </div>
        </label>

        <label className="field">
          <span>中獎揭曉音效</span>
          <div className="sfx-grid">
            {SFX_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                className={`sfx-chip${audio.winSfx === key ? ' active' : ''}`}
                onClick={() => {
                  updateAudio({ winSfx: key })
                  if (key !== 'none' && audio.sfxEnabled) playSfx(key, audio.sfxVolume)
                }}
              >
                {SFX_LABELS[key]}
              </button>
            ))}
          </div>
        </label>

        <div className="field">
          <span>音效音量</span>
          <Slider
            value={Math.round(audio.sfxVolume * 100)}
            min={0}
            max={100}
            onChange={(v) => updateAudio({ sfxVolume: v / 100 })}
            format={(v) => `${v}%`}
          />
        </div>
      </Section>
    </>
  )
}
