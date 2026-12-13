import { useId, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Select, Space, Typography } from 'antd'
import { serviceApi } from './api'

export function ServiceIconPicker({ label, value, feedback, hint, disabled, onChange }: { label: string; value?: string; feedback: { 'aria-invalid': boolean; 'aria-describedby'?: string; status?: 'error' }; hint: ReactNode; disabled: boolean; onChange: (name: string) => void }) {
  const id = useId()
  const catalog = useQuery({ queryKey: ['linjian', 'service-icons'], queryFn: serviceApi.icons, staleTime: 300_000 })
  const items = catalog.data?.items ?? [{ name: 'service', label: '通用服务', group: '通用功能' }]
  const groups = new Set(items.map(icon => icon.group))
  const renderIcon = (name: string, label: string) => <Space size={6} className="service-editor-icon-value"><img src={`/api/v1/service-icons/v1/${encodeURIComponent(name)}.png`} alt="" width={24} height={24} />{label}</Space>
  const options = Array.from(groups, group => ({ label: group, options: items.filter(icon => icon.group === group).map(icon => ({
    value: icon.name, title: `${icon.label} ${group}`, label: icon.label,
  })) }))
  return <label className="service-editor-field"><span id={id} className="service-editor-label">{label}<Typography.Text type="danger" aria-hidden="true">*</Typography.Text></span>
    <Select aria-labelledby={id} aria-required {...feedback} value={value} options={options} showSearch optionFilterProp="title" loading={catalog.isFetching} disabled={disabled} onChange={onChange}
      optionRender={option => renderIcon(String(option.value), String(option.label))}
      labelRender={selected => renderIcon(String(selected.value), items.find(icon => icon.name === selected.value)?.label ?? String(selected.value))} />{hint}
  </label>
}
