import { useMemo } from 'react'
import { useStore } from '../store/useStore'
import { partitionMergedDeptGroups } from '../lib/draw'
import { BATCH_LIMIT, MAX_WINS_LIMIT } from '../lib/drawLimits'
import { WINNER_SORTS, WINNER_SORT_LABELS, effectiveWinnerSort } from '../lib/winnerPages'
import type { WinnerSort } from '../store/types'
import { NumberInput, Section, Switch } from './ui'

export function DrawSection() {
  const draw = useStore((s) => s.draw)
  const updateDraw = useStore((s) => s.updateDraw)
  const people = useStore((s) => s.people)
  const hasDept = useStore((s) => s.roster.hasDept)
  const roster = useStore((s) => s.roster)
  const wantedSort: WinnerSort = draw.winnerSort ?? 'dept'
  const usedSort = effectiveWinnerSort(wantedSort, roster)
  /** 合併 <5 人小部門後的有效保底分組數 —— 決定「部門保底」要到多少人一輪才會生效 */
  const deptPart = useMemo(() => partitionMergedDeptGroups(people), [people])
  const deptCount = deptPart.groups.size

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

      <Section title="得主名單分頁" sub="WINNER PAGES">
        <label className="field" style={{ maxWidth: 300 }}>
          <span>一頁放不下時的排序</span>
          <select value={wantedSort} onChange={(e) => updateDraw({ winnerSort: e.target.value as WinnerSort })} aria-label="得主名單一頁放不下時的排序">
            {WINNER_SORTS.map((sort) => (
              <option key={sort} value={sort}>{WINNER_SORT_LABELS[sort]}</option>
            ))}
          </select>
        </label>
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.8, marginTop: 4 }}>
          一輪抽出的人一個畫面放不下時（例如一次抽一千位），大螢幕的全螢幕名單會自動分頁，並照這裡選的欄位排好：
          照部門或分區時，同一個部門盡量放在同一頁，頁面上方會標出「這一頁是哪些部門」，主持人可以請該部門看螢幕。
          翻頁用空白鍵、方向鍵或簡報筆，也可以從抽獎控制台或手機遙控翻頁。一頁放得下的名單不重排，維持抽出的順序。
          屬於好幾個分區的人算在排最前面的那個分區。
        </p>
        {usedSort !== wantedSort && (
          <p style={{ fontSize: 12.5, color: 'var(--danger-text)', lineHeight: 1.7 }}>
            這次的名單沒有「{WINNER_SORT_LABELS[wantedSort]}」可以排，實際會照「{WINNER_SORT_LABELS[usedSort]}」排。
          </p>
        )}
      </Section>

      <Section title="每輪抽取人數" sub="ROUND LIMIT">
        <label className="field" style={{ maxWidth: 300 }}>
          <span>每輪人數上限（硬限制）</span>
          <NumberInput
            value={draw.batchMax}
            min={1}
            max={BATCH_LIMIT}
            onChange={(v) => updateDraw({ batchMax: v })}
          />
          <span className="hint">大螢幕與控制台的「＋」最多只能加到這個人數的上限</span>
        </label>

        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.8, marginTop: 4 }}>
          預設一次把該獎項剩下的名額抽完；想分幾輪抽，到「流程編排」該獎項的設定改「每輪抽幾位」。
          實際人數還會受上面這個上限、剩餘名額與可抽人數限制，取最小值。
        </p>

        {hasDept && draw.deptCoverage && deptCount > 0 && draw.batchMax < deptCount && (
          <p style={{ fontSize: 12.5, color: 'var(--danger-text)', lineHeight: 1.7 }}>
            ⚠ 目前上限 {draw.batchMax} 人，低於名單合併後的 {deptCount} 個保底分組
            {deptPart.smallDeptNames.size > 0
              ? `（已將 ${deptPart.smallDeptNames.size} 個不滿 ${deptPart.smallDeptThreshold} 人的小部門合併為 1 組）`
              : ''}
            —— 「部門保底」永遠不會生效。要保證每個分組都有人中獎，
            請把上限調到 <b>{deptCount}</b> 或更高。
          </p>
        )}
      </Section>

      <Section title="中獎規則" sub="RULES">
        <div className="form-grid">
          <label className="field">
            <span>每人最多中獎次數</span>
            <NumberInput
              value={draw.maxWinsPerPerson}
              min={1}
              max={MAX_WINS_LIMIT}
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
          {!hasDept && (
            <>
              <b style={{ color: 'var(--danger-text)' }}>這次名單沒有部門欄（見「名單管理」的名單設定），部門保底與平衡提權不會生效。</b>
              <br />
            </>
          )}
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
