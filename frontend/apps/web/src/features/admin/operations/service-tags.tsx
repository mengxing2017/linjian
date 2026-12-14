import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, InputNumber, Space, Switch, Table } from 'antd'
import { serviceApi, type ServiceTag, type ServiceTagInput } from './api'

const queryKey = ['operation-service-tags'] as const
const blank: ServiceTagInput = { name: '', sort_order: 0, archived: false, revision: 0 }
const scopedQueryKey = (school?: string) => [...queryKey, school ?? 'platform']

export function useServiceTags(school?: string) {
  return useQuery({ queryKey: scopedQueryKey(school), queryFn: () => serviceApi.tags(school) })
}

export function useCreateServiceTag(school?: string) {
  const cache = useQueryClient()
  return async (name: string) => {
    const tag = await serviceApi.saveTag({ ...blank, name })
    const key = scopedQueryKey(school)
    await cache.cancelQueries({ queryKey: key, exact: true })
    cache.setQueryData<Awaited<ReturnType<typeof serviceApi.tags>>>(key, current => ({
      id: current?.id ?? 'current',
      items: [...(current?.items ?? []).filter(item => item.id !== tag.id), tag],
    }))
    void cache.invalidateQueries({ queryKey, refetchType: 'none' })
    return tag
  }
}

export function ServiceTagManager({ close }: { close: () => void }) {
  const tags = useServiceTags()
  const cache = useQueryClient()
  const [editing, setEditing] = useState<string>()
  const [form, setForm] = useState<ServiceTagInput>(blank)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function edit(tag?: ServiceTag) {
    setEditing(tag?.id)
    setForm(tag ? { name: tag.name, sort_order: tag.sort_order, archived: tag.archived, revision: tag.revision } : blank)
    setError('')
  }

  async function save() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await serviceApi.saveTag({ ...form, name: form.name.trim() }, editing)
      edit()
      await cache.invalidateQueries({ queryKey })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '标签保存失败')
    } finally {
      setBusy(false)
    }
  }

  return <Drawer title="服务分类标签" open onClose={close}>
    {tags.isError && <Alert type="error" title={tags.error.message} action={<Button onClick={() => void tags.refetch()}>重试</Button>} />}
    <Table<ServiceTag> rowKey="id" size="small" loading={tags.isFetching} dataSource={tags.data?.items ?? []} columns={[
      { title: '名称', dataIndex: 'name' },
      { title: '排序', dataIndex: 'sort_order' },
      { title: '状态', render: (_, tag) => tag.archived ? '已归档' : '使用中' },
      { title: '操作', render: (_, tag) => <Button type="link" disabled={busy} onClick={() => edit(tag)}>编辑</Button> },
    ]} />
    <form onSubmit={event => { event.preventDefault(); void save() }}>
      <Space orientation="vertical" className="full-width">
        <strong>{editing ? '编辑标签' : '新增标签'}</strong>
        <label className="service-editor-field">标签名称<Input aria-label="标签名称" maxLength={20} value={form.name} disabled={busy} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label className="service-editor-field">分区排序（数值越小越靠前）<InputNumber aria-label="分区排序" precision={0} min={-2147483648} max={2147483647} value={form.sort_order} disabled={busy} onChange={value => setForm({ ...form, sort_order: value ?? 0 })} /></label>
        {editing && <label>归档 <Switch aria-label="归档标签" disabled={busy} checked={form.archived} onChange={archived => setForm({ ...form, archived })} /></label>}
        {error && <Alert type="error" title={error} />}
        <Space><Button type="primary" htmlType="submit" disabled={!form.name.trim()} loading={busy}>保存标签</Button>{editing && <Button disabled={busy} onClick={() => edit()}>新增标签</Button>}</Space>
      </Space>
    </form>
  </Drawer>
}
