import { useEffect, useState, type ReactNode } from 'react'

export function Section({
  title,
  sub,
  actions,
  children,
}: {
  title: string
  sub?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="card">
      <div className="card-title">
        <strong>{title}</strong>
        {sub && <span className="sub">{sub}</span>}
        {actions && <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>{actions}</span>}
      </div>
      {children}
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span>{label}</span>
    </label>
  )
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  return (
    <div className="slider-row">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="val">{format ? format(value) : value}</span>
    </div>
  )
}

/** 數字輸入：允許中間態輸入，失焦或 Enter 鍵時才夾緊數值並提交 */
export function NumberInput({
  value,
  min,
  max,
  onChange,
  ariaLabel,
  disabled,
}: {
  value: number
  min: number
  max: number
  onChange: (v: number) => void
  ariaLabel?: string
  disabled?: boolean
}) {
  const [text, setText] = useState(String(value))

  useEffect(() => {
    setText(String(value))
  }, [value])

  const commit = (raw: string) => {
    const n = Number(raw)
    if (!Number.isFinite(n)) {
      setText(String(value))
      return
    }
    const clamped = Math.max(min, Math.min(max, Math.round(n)))
    onChange(clamped)
    setText(String(clamped))
  }

  return (
    <input
      type="number"
      aria-label={ariaLabel}
      value={text}
      disabled={disabled}
      min={min}
      max={max}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit((e.target as HTMLInputElement).value)
      }}
    />
  )
}
