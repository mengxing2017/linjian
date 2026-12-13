import { useState } from 'react'
import { Alert, Button, Input, Select, Space } from 'antd'

export type Lookup = 'account_id' | 'record_id' | 'nickname'
export type GovernanceSearch<Status extends string> = { mode: Lookup; value: string; status?: Status; page: number }
type Option<Value extends string> = { value: Value; label: string }

export function GovernanceSearchForm<Status extends string>({ search, onSearch, modes, statuses, statusLabel }: {
  search: GovernanceSearch<Status>; onSearch: (next: GovernanceSearch<Status>) => void
  modes: Option<Lookup>[]; statuses: Option<Status>[]; statusLabel: string
}) {
  const [mode, setMode] = useState(search.mode)
  const [value, setValue] = useState(search.value)
  const [status, setStatus] = useState(search.status)
  const [error, setError] = useState('')
  const label = modes.find(option => option.value === mode)?.label
  return <form onSubmit={event => {
    event.preventDefault()
    const entered = value.trim()
    if (entered && mode !== 'nickname' && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(entered)) {
      setError(`请输入完整的${label}`)
      return
    }
    setError('')
    onSearch({ mode, value: entered, status, page: 1 })
  }}>
    <Space wrap>
      <Select aria-label="查找方式" options={modes} value={mode} onChange={next => { setMode(next); setValue(''); setError('') }} />
      <Input aria-label={label} placeholder={label} maxLength={mode === 'nickname' ? 64 : 36} value={value} onChange={event => setValue(event.target.value)} />
      <Select aria-label={statusLabel} placeholder={statusLabel} style={{ minWidth: 140 }} allowClear options={statuses} value={status} onChange={setStatus} />
      <Button type="primary" htmlType="submit" aria-label="查询">查询</Button>
      <Button onClick={() => { setMode(modes[0].value); setValue(''); setStatus(undefined); setError(''); onSearch({ mode: modes[0].value, value: '', page: 1 }) }}>重置</Button>
    </Space>
    {error && <Alert type="error" title={error} />}
  </form>
}

export function accountLookup(search: GovernanceSearch<string>) {
  if (search.value && search.mode === 'account_id') return { account_id: search.value }
  if (search.value && search.mode === 'record_id') return { record_id: search.value }
  return {}
}
