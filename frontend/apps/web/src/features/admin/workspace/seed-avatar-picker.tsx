import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from 'antd'
import { postSeed } from './api'
import { useSchoolPermission } from './permissions-context'

export function AvatarTile({ school, slot, author }: { school: string; slot: number; author?: string }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const can = useSchoolPermission()
  const query = useQuery({
    queryKey: ['linjian', 'seed-avatar', school, slot, author],
    queryFn: ({ signal }) => author
      ? postSeed.authorAvatar(school, author, signal)
      : postSeed.avatar(school, slot, signal),
    enabled: can('content.simulation.manage'),
    staleTime: Infinity,
  })
  useEffect(() => {
    setFailed(false)
    if (!query.data) { setUrl(''); return }
    const value = URL.createObjectURL(new Blob([query.data]))
    setUrl(value)
    return () => URL.revokeObjectURL(value)
  }, [query.data])
  return url && !failed ? (
    <img className="seed-avatar-image" width={32} height={32} src={url}
      alt={`内置头像 ${slot + 1}`} onError={() => setFailed(true)} />
  ) : (
    <span className="seed-avatar-placeholder" aria-label={failed || query.isError ? `头像 ${slot + 1} 加载失败` : `头像 ${slot + 1} 加载中`}>?</span>
  )
}

export function SeedAvatarPicker({ school, slots, value, label, disabled, onChange }: {
  school: string
  slots: number[]
  value?: number | null
  label: string
  disabled: boolean
  onChange: (slot: number | null) => void
}) {
  const cache = useQueryClient()
  const [expanded, setExpanded] = useState(false)
  const [reload, setReload] = useState(0)
  const selected = value ?? null
  const remaining = slots.slice(6)
  const visible = expanded ? slots : slots.slice(0, 6)
  return (
    <section className="seed-avatar-picker" aria-label={`${label} 头像`}>
      <div className="seed-avatar-heading">头像 <span>{selected === null ? '随机头像' : `已选头像 ${selected + 1}`}</span></div>
      <div className="seed-avatar-grid" role="group" aria-label={`${label} 头像选项`}>
        <button type="button" className="seed-avatar-choice" disabled={disabled} aria-pressed={selected === null}
          aria-label={`${label} 随机头像`} onClick={() => onChange(null)}><span className="seed-avatar-random">⚄</span></button>
        {visible.map((slot) => (
          <button type="button" className="seed-avatar-choice" key={slot} disabled={disabled}
            aria-pressed={selected === slot} aria-label={`${label} 选择头像 ${slot + 1}`}
            onClick={() => onChange(slot)}><AvatarTile key={reload} school={school} slot={slot} /></button>
        ))}
      </div>
      <div className="seed-avatar-tools">
        {remaining.length > 0 && <Button type="link" disabled={disabled}
          aria-expanded={expanded} onClick={() => setExpanded((old) => !old)}>
          {expanded ? '收起头像' : `展开其余 ${remaining.length} 款头像`}
        </Button>}
        <Button type="link" disabled={disabled} onClick={() => {
          void cache.resetQueries({ queryKey: ['linjian', 'seed-avatar', school] })
          setReload((old) => old + 1)
        }}>重新加载头像</Button>
      </div>
    </section>
  )
}
