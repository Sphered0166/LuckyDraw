import { useStore } from '../store/useStore'
import { NumberInput, Section, Switch } from './ui'

export function DrawSection() {
  const draw = useStore((s) => s.draw)
  const updateDraw = useStore((s) => s.updateDraw)

  return (
    <>
      <Section title="滾動與揭曉" sub="ROLLING">
        <div className="form-grid">
          <label className="field">
            <span>滾動更新間隔</span>
            <NumberInput
              value={draw.rollInterval}
              min={30}
              max={600}
              onChange={(v) => updateDraw({ rollInterval: v })}
            />
            <span className="hint">毫秒，越小名字跳動越快，預設 90ms</span>
          </label>

          <label className="field">
            <span>揭曉出場間隔</span>
            <NumberInput
              value={draw.revealDelay}
              min={0}
              max={600}
              onChange={(v) => updateDraw({ revealDelay: v })}
            />
            <span className="hint">每個人依次彈出的間隔，0 表示同時出現</span>
          </label>

          <label className="field">
            <span>自動停止（秒）</span>
            <NumberInput
              value={draw.autoStopSeconds}
              min={0}
              max={60}
              onChange={(v) => updateDraw({ autoStopSeconds: v })}
            />
            <span className="hint">0 表示手動點停止；設成 3 就是滾動 3 秒後自動揭曉</span>
          </label>
        </div>
      </Section>

      <Section title="中獎規則" sub="RULES">
        <div className="form-grid">
          <label className="field">
            <span>每人最多中獎次數</span>
            <NumberInput
              value={draw.maxWinsPerPerson}
              min={1}
              max={20}
              onChange={(v) => updateDraw({ maxWinsPerPerson: v })}
            />
            <span className="hint">
              設為 1 即「中過獎的人不再參與下一輪」。次數是跨分區、跨獎項合計，同時屬於多個分區也一樣只能中一次。
              設為 2 以上允許重複中獎；設得比總輪數還大就等於不限制，可能有人每個獎都中。
            </span>
          </label>
        </div>

        <div className="row" style={{ gap: 26 }}>
          <Switch
            checked={draw.deptCoverage}
            onChange={(v) => updateDraw({ deptCoverage: v })}
            label="部門保底與一至四等獎平衡提權"
          />
          <Switch
            checked={draw.confetti}
            onChange={(v) => updateDraw({ confetti: v })}
            label="中獎灑金特效"
          />
          <Switch
            checked={draw.soundOnDraw}
            onChange={(v) => updateDraw({ soundOnDraw: v })}
            label="抽獎過程播放音效"
          />
        </div>

        <p
          className="hint"
          style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginTop: 14, lineHeight: 1.7 }}
        >
          <b style={{ color: 'var(--gold)' }}>部門保底與平衡規則</b>
          ：小部門合併閾值隨規模自適應（下限 5 人，人多時按平均部門人數約 20% 提高），低於閾值的小部門會自動拼湊為 1 個「小部門聯合組」參與保底（避免小科室前幾輪幾乎必中、失去爭奪大獎的機會）。
          本輪名額 ≥ 合併後分組數時，每組先保底 1 人再全體隨機；
          抽到<b style={{ color: 'var(--gold)' }}>一、二、三、四等獎</b>且名額不足全覆蓋時，
          會按分組規模自適應選出累計中獎最少的 4 ~ 10 個分組（約 35%），按平滑反比曲線「(平均分組人數 / 目前組剩餘人數)^0.75」計算倍率（1.0× ~ 3.0×，人越少倍率越高，高於均值的大部門保持基準 1.0× 不提權也不降權），且<b style={{ color: 'var(--gold)' }}>二、三、四等獎</b>同獎項內不重複抽出同一部門；
          <b style={{ color: 'var(--gold)' }}>特等獎</b>始終保持純隨機不提權。
        </p>
      </Section>
    </>
  )
}
