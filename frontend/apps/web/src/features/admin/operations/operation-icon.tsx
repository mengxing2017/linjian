import { useState, type ReactNode } from 'react'
import { Select } from 'antd'
import type { IconTone, IconVisual } from './api'
import tones from './operation-icon-tones.json'
import './operation-icon.css'

const neutral: IconVisual = { version: 2, asset_key: 'fallback', tone: 'slate' }
const defaultTone = 'default'

export function OperationIcon({ visual, tone, legacy }: { visual?: IconVisual; tone?: IconTone | null; legacy?: ReactNode }) {
  const [failed, setFailed] = useState('')
  const [fallbackFailed, setFallbackFailed] = useState(false)
  if (!visual && legacy) return <span className="operation-icon operation-icon-legacy">{legacy}</span>
  const known = visual?.version === 2 && /^[a-z-]+$/.test(visual.asset_key) && Object.hasOwn(tones, visual.tone)
  const usable = known && visual.asset_key !== failed
  const selected = usable ? visual : neutral
  const colors = tones[usable && tone && Object.hasOwn(tones, tone) ? tone : selected.tone]
  return <span aria-hidden="true" className="operation-icon" style={{ background: `linear-gradient(145deg, ${colors[1]}, ${colors[2]})` }}>
    {selected.asset_key === neutral.asset_key && fallbackFailed ? <span>·</span> : <img
      key={selected.asset_key}
      src={`/api/v1/operation-icons/v2/${selected.asset_key}.png`}
      alt=""
      onError={() => {
        if (selected.asset_key === neutral.asset_key) setFallbackFailed(true)
        else setFailed(selected.asset_key)
      }}
    />}
  </span>
}

export function IconTonePicker({ value, disabled, onChange }: { value?: IconTone | null; disabled?: boolean; onChange: (value: IconTone | null) => void }) {
  return <label className="operation-icon-tone">
    图标配色
    <Select aria-label="图标配色" disabled={disabled} value={value ?? defaultTone} options={[
      { value: defaultTone, label: '使用默认配色' },
      ...Object.entries(tones).map(([key, colors]) => ({ value: key, label: colors[0] })),
    ]} onChange={tone => onChange(tone === defaultTone ? null : tone as IconTone)} />
  </label>
}
