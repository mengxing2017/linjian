import { useId, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Select, Space } from 'antd'
import { serviceApi } from './api'

export function ServiceIconPicker({ label, value, feedback, hint, onChange }: { label: string; value?: string; feedback: { 'aria-invalid': boolean; 'aria-describedby'?: string; status?: 'error' }; hint: ReactNode; onChange: (name: string) => void }) {
  const id = useId()
  const catalog = useQuery({ queryKey: ['linjian', 'service-icons'], queryFn: serviceApi.icons, staleTime: 300_000 })
  const items = catalog.data?.items ?? [{ name: 'service', label: '通用服务', group: '通用功能' }]
  const groups = new Set(items.map(icon => icon.group))
  const options = Array.from(groups, group => ({ label: group, options: items.filter(icon => icon.group === group).map(icon => ({
    value: icon.name, title: `${icon.label} ${group}`, label: <Space size={6}><img src={`/api/v1/service-icons/v1/${encodeURIComponent(icon.name)}.png`} alt="" width={24} height={24} />{icon.label}</Space>,
  })) }))
  return <label><span id={id}>{label}<span aria-hidden="true"> *</span></span>
    <Select aria-labelledby={id} aria-required {...feedback} value={value} options={options} showSearch optionFilterProp="title" loading={catalog.isFetching} onChange={onChange} />{hint}
  </label>
}
