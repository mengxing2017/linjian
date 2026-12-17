import { RequiredLabel } from '../../../shared/required-label'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, InputNumber, Space, Switch, Table } from 'antd'
import { serviceApi, type ServiceTag, type ServiceTagInput } from './api'

const queryKey = ['operation-service-tags'] as const
const blank: ServiceTagInput = { name: '', sort_order: 0, archived: false, revision: 0 }
export function useServiceTags() {
  return useQuery({ queryKey, queryFn: () => serviceApi.tags() })
}

export function useCreateServiceTag() {
  const cache = useQueryClient()
  return async (name: string) => {
    const tag = await serviceApi.saveTag({ ...blank, name })
    await cache.cancelQueries({ queryKey, exact: true })
    cache.setQueryData<Awaited<ReturnType<typeof serviceApi.tags>>>(queryKey, current => ({
      id: current?.id ?? 'current',
      items: [...(current?.items ?? []).filter(item => item.id !== tag.id), tag],
    }))
    void cache.invalidateQueries({ queryKey, refetchType: 'none' })
    return tag
  }
}

export function ServiceTagManager() {
  const tags = useServiceTags()
  const cache = useQueryClient()
  const [editing, setEditing] = useState<string | null>()
  const [form, setForm] = useState<ServiceTagInput>(blank)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)

  function edit(tag?: ServiceTag) {
    setEditing(tag?.id ?? null)
    setForm(tag ? { name: tag.name, sort_order: tag.sort_order, archived: tag.archived, revision: tag.revision } : blank)
    setError('')
  }

  async function save() {
    if (pending.current || !form.name.trim()) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await serviceApi.saveTag({ ...form, name: form.name.trim() }, editing ?? undefined)
      setEditing(undefined)
      await cache.invalidateQueries({ queryKey })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '标签保存失败')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const close = () => { if (!pending.current) setEditing(undefined) }
  return <section className="service-list-panel">
    <Space wrap>
      <span>分类标签由平台统一维护，各学校共用。</span>
      <Button type="primary" disabled={busy} onClick={() => edit()}>新增分类标签</Button>
    </Space>
    {tags.isError && <Alert type="error" title={tags.error.message} action={<Button onClick={() => void tags.refetch()}>重试</Button>} />}
    <Table<ServiceTag> rowKey="id" size="small" loading={tags.isFetching} dataSource={tags.data?.items ?? []} columns={[
      { title: '名称', dataIndex: 'name' },
      { title: '排序', dataIndex: 'sort_order' },
      { title: '状态', render: (_, tag) => tag.archived ? '已归档' : '使用中' },
      { title: '操作', render: (_, tag) => <Button type="link" disabled={busy} onClick={() => edit(tag)}>编辑</Button> },
    ]} />
    {editing !== undefined && <Drawer title={editing ? '编辑分类标签' : '新增分类标签'} open onClose={close}
      footer={<div className="drawer-actions"><Button disabled={busy} onClick={close}>取消</Button><Button type="primary" htmlType="submit" form="service-tag-form" disabled={!form.name.trim()} loading={busy}>保存标签</Button></div>}>
      <form id="service-tag-form" onSubmit={event => { event.preventDefault(); void save() }}>
        <Space orientation="vertical" className="full-width">
        <label className="service-editor-field"><RequiredLabel>标签名称</RequiredLabel><Input aria-required aria-label="标签名称" maxLength={20} value={form.name} disabled={busy} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        <label className="service-editor-field">分区排序（数值越小越靠前）<InputNumber aria-label="分区排序" precision={0} min={-2147483648} max={2147483647} value={form.sort_order} disabled={busy} onChange={value => setForm({ ...form, sort_order: value ?? 0 })} /></label>
        <label>归档 <Switch aria-label="归档标签" disabled={busy} checked={form.archived} onChange={archived => setForm({ ...form, archived })} /></label>
        {error && <Alert type="error" title={error} />}
        </Space>
      </form>
    </Drawer>}
  </section>
}
