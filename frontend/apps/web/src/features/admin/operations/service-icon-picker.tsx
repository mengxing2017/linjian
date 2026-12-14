import { useId, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Select, Space, Typography } from 'antd'
import { serviceApi } from './api'
import type { IconTone } from './api'
import { OperationIcon } from './operation-icon'

export function ServiceIconPicker({ label, value, feedback, hint, disabled, onChange, tone, title, external }: { label: string; value?: string; feedback: { 'aria-invalid': boolean; 'aria-describedby'?: string; status?: 'error' }; hint: ReactNode; disabled: boolean; onChange: (name: string) => void; tone?: IconTone | null; title: string; external: boolean }) {
  const id = useId()
  const catalog = useQuery({ queryKey: ['linjian', 'service-icons'], queryFn: serviceApi.icons, staleTime: 300_000 })
  const items = catalog.data?.items ?? [{ name: 'service', label: '通用服务', group: '通用功能' }]
  const groups = new Set(items.map(icon => icon.group))
  const icon = (name: string, override?: IconTone | null) => <OperationIcon
    visual={items.find(item => item.name === name)?.icon_visual}
    tone={override}
    legacy={<img src={`/api/v1/service-icons/v1/${encodeURIComponent(name)}.png`} alt="" />}
  />
  const renderIcon = (name: string, label: string, override?: IconTone | null) => <Space size={6} className="service-editor-icon-value">{icon(name, override)}{label}</Space>
  const options = Array.from(groups, group => ({ label: group, options: items.filter(icon => icon.group === group).map(icon => ({
    value: icon.name, title: `${icon.label} ${group}`, label: icon.label,
  })) }))
  return <div className="service-editor-field"><label className="service-editor-field"><span id={id} className="service-editor-label">{label}<Typography.Text type="danger" aria-hidden="true">*</Typography.Text></span>
    <Select aria-labelledby={id} aria-required {...feedback} value={value} options={options} showSearch optionFilterProp="title" loading={catalog.isFetching} disabled={disabled} onChange={onChange}
      optionRender={option => renderIcon(String(option.value), String(option.label))}
      labelRender={selected => renderIcon(String(selected.value), items.find(icon => icon.name === selected.value)?.label ?? String(selected.value), tone)} />{hint}
  </label>{value && <div className="operation-service-preview" aria-label="首页服务入口预览">
    {icon(value, tone)}<span title={title}>{title || '入口名称'}{external ? ' ↗' : ''}</span>
  </div>}</div>
}
