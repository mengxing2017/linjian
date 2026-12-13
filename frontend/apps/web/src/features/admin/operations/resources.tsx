import { formatLocalDateTime } from '../../../shared/format-date'
import { useSchoolPermission } from '../workspace/permissions-context'
import { LocalDateTimePicker } from '../../../shared/date-picker'
import { PaginationControls } from '../../../shared/pagination-controls'
import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag } from 'antd'
import { operationsApi as api, type Module, type Filters, type OperationResource, type OperationInput } from './api'
import { MediaPicker } from './media-picker'
import { actionColumn, RowActions } from '../../../shared/row-actions'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { ThumbnailGallery } from '../../../shared/image-thumbnail'
import { HomeBanners } from './home-banners'
const strategyLabels = { always: '每次进入都弹出', daily: '每天首次弹出', interval: '按间隔天数弹出' }
const localDate = (v: string | null) => v ? new Date(new Date(v).getTime() - new Date(v).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
const time = (v: string | null) => formatLocalDateTime(v, '不限制')
export function OperationResources({ school, schoolName, platformAdmin, module }: { school?: string; schoolName?: string; platformAdmin: boolean; schoolAdmin: boolean; module: Module }) {
  return module === 'home-banners' ? <HomeBanners school={school} schoolName={schoolName} platformAdmin={platformAdmin} />
    : <GroupQrCodes school={school} platformAdmin={platformAdmin} />
}
const module = 'group-qrcodes'
function GroupQrCodes({ school, platformAdmin }: { school?: string; platformAdmin: boolean }) {
  const [scope, setScope] = useState(new URLSearchParams(window.location.search).get('scope') === 'platform' || !school ? 'platform' : 'school')
  const [filters, setFilters] = useState<Filters>({ page: 1, size: 20 })
  const [editing, setEditing] = useState<OperationResource>(), [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const defaults = scope === 'platform', selected = defaults && platformAdmin ? undefined : school
  const capture = useOperationScope(`${selected}:${module}:${scope}`)
  const deleting = useRef(false)
  const can = useSchoolPermission()
  const prefix = 'operation.qrcode'
  const canEdit = defaults ? platformAdmin : can(`${prefix}.update`)
  const canCreate = defaults ? platformAdmin : can(`${prefix}.create`)
  const canDelete = defaults ? platformAdmin : can(`${prefix}.delete`)
  const canRead = platformAdmin || can(`${prefix}.read`)
  const q = useQuery({ queryKey: ['linjian', 'operations', module, selected, scope, filters], queryFn: ({ signal }) => api.list(selected, module, { ...filters, defaults: defaults && !platformAdmin }, signal), enabled: canRead && (platformAdmin || !!school) })
  function removeResource(resource: OperationResource) {
    const active = capture()
    Modal.confirm({ title: `确认删除“${resource.title}”？`, content: '删除后立即停止展示，历史统计保留。', onOk: async () => {
      if (!active() || deleting.current) return
      deleting.current = true; setError('')
      try {
        await api.remove(selected, module, resource.id, resource.revision)
        if (!active()) return
        notifySuccess('运营资源已删除')
        await refreshAfterWrite(() => q.refetch(), () => { if (active()) setError('运营资源已删除，列表刷新失败，请刷新查看') })
      } catch (failure) { if (active()) setError(failure instanceof Error ? failure.message : '删除失败'); throw failure }
      finally { deleting.current = false }
    } })
  }
  function change(v: Partial<Filters>) { setFilters({ ...filters, ...v, page: 1 }) }
  if (!canRead) return <Alert type="warning" title="尚未获得此项权限，请联系平台管理员授权。" />
  return <section>
    <Space wrap>
      <Select aria-label="配置范围" style={{ width: 150 }} value={scope} options={[...(school ? [{ value: 'school', label: '当前学校' }] : []), { value: 'platform', label: '平台默认' }]} onChange={v => { setScope(v); setFilters({ page: 1, size: 20 }); setOpen(false) }} />
      <Input.Search aria-label="名称查询" placeholder="按名称查询" value={filters.search ?? ''} onChange={e => change({ search: e.target.value })} />
      <Select aria-label="状态筛选" style={{ width: 140 }} value={filters.status ?? ''} options={[{ value: '', label: '全部状态' }, { value: 'normal', label: '正常' }, { value: 'hidden', label: '隐藏' }]} onChange={status => change({ status })} />
      <Select aria-label="展示时机筛选" style={{ width: 190 }} popupMatchSelectWidth={false} value={filters.strategy ?? ''} options={[{ value: '', label: '全部展示时机' }, ...Object.entries(strategyLabels).map(([value, label]) => ({ value, label }))]} onChange={strategy => change({ strategy })} />
      <label>开始时间自（本地时间）<LocalDateTimePicker value={localDate(filters.starts_at ?? null)} onChange={value => change({ starts_at: value ? new Date(value).toISOString() : undefined })} /></label>
      <label>结束时间至（本地时间）<LocalDateTimePicker value={localDate(filters.ends_at ?? null)} onChange={value => change({ ends_at: value ? new Date(value).toISOString() : undefined })} /></label>
      <Button onClick={() => setFilters({ page: 1, size: 20 })}>重置筛选</Button><Button onClick={() => void q.refetch()}>刷新</Button>
      {canCreate && <Button type="primary" onClick={() => { setEditing(undefined); setOpen(true) }}>添加</Button>}
      {defaults && <Tag>{platformAdmin ? '平台累计' : '平台默认 · 只读'}</Tag>}
    </Space>
    {(error || q.error) && <Alert type="error" title={error || q.error?.message} />}
    <Table<OperationResource> className="linjian-data-table" tableLayout="fixed" rowKey="id" loading={q.isFetching} dataSource={q.data?.items ?? []} pagination={false} scroll={{ x: 1340 }} columns={[
      { title: '名称', width: 200, dataIndex: 'title' },
      { title: '所属学校', width: 200, dataIndex: 'school_name' },
      { title: '图片', width: 100, render: (_, r) => r.image_url ? <ThumbnailGallery key={`${selected}:${r.id}`} sources={[r.image_url]} label={r.title} width={70} height={60} /> : '未配置' },
      { title: '展示时机', width: 200, render: (_, r) => `${strategyLabels[r.popup_strategy]}${r.popup_strategy === 'interval' ? `（${r.popup_interval_days}天）` : ''}` },
      { title: '状态', width: 140, render: (_, r) => <><Tag color={r.active ? 'success' : 'default'}>{r.active ? '正常' : '隐藏'}</Tag>{r.needs_repair && <Tag color="warning">待修复</Tag>}</> },
      { title: '开始展示时间（本地）', width: 180, dataIndex: 'starts_at', render: time }, { title: '结束展示时间（本地）', width: 180, dataIndex: 'ends_at', render: time },
      actionColumn<OperationResource>({ width: 140, render: (r) => <RowActions label={r.title} actions={[
        { key: 'edit', label: canEdit ? '编辑' : '查看', onClick: () => { setEditing(r); setOpen(true) } },
        ...(canDelete ? [{ key: 'delete', label: '删除', danger: true, onClick: () => removeResource(r) }] : []),
      ]} /> }),
    ]} />
    <PaginationControls page={filters.page ?? 1} more={q.data?.page?.has_more} busy={q.isFetching} subject="运营资源" change={page => setFilters({ ...filters, page })} />
    {open && <Drawer open size="large" title={canEdit ? editing ? '编辑' : '添加' : '查看'} onClose={() => setOpen(false)}>
      <QrCodeEditor key={`${selected}:${editing?.id ?? 'new'}`} school={selected} item={editing} readOnly={editing ? !canEdit : !canCreate} onSaved={async () => { await q.refetch({ throwOnError: true }); setOpen(false) }} />
    </Drawer>}
  </section>
}
function QrCodeEditor({ school, item, readOnly, onSaved }: { school?: string; item?: OperationResource; readOnly: boolean; onSaved: () => Promise<void> }) {
  const capture = useOperationScope(`${school}:${module}:${item?.id ?? 'new'}`)
  const pending = useRef(false)
  const [written, setWritten] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [form, setForm] = useState<OperationInput>({ revision: item?.revision ?? 0, title: item?.title ?? '', content: item?.content ?? '', image_ref: item?.image_ref ?? { kind: 'asset', id: '' }, action: { kind: 'none' }, active: item?.active ?? true, sort_order: item?.sort_order ?? 0, starts_at: item?.starts_at ?? null, ends_at: item?.ends_at ?? null, popup_strategy: item?.popup_strategy ?? 'daily', popup_interval_days: item?.popup_interval_days ?? 1 })
  const [preview, setPreview] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  function change(v: Partial<OperationInput>) { setForm({ ...form, ...v }); setPreview(false) }
  function validate() {
    if (uploading) throw new Error('请等待图片上传完成')
    if (!form.title.trim() || !form.image_ref.id) throw new Error('请填写名称并选择图片')
    if (form.starts_at && form.ends_at && form.ends_at <= form.starts_at) throw new Error('结束展示时间必须晚于开始')
  }
  function save() {
    if (pending.current || written || readOnly) return
    const active = capture()
    try {
      validate()
    } catch (e) {
      setError((e as Error).message)
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    void api
      .save(school, module, form, item?.id)
      .then(async () => {
        if (!active()) return
        setWritten(true)
        notifySuccess(item ? '运营资源已保存' : '运营资源已创建')
        await refreshAfterWrite(onSaved, () => { if (active()) setError('运营资源已保存，列表刷新失败，请重试刷新') })
      })
      .catch((e) => { if (active()) setError(e instanceof Error ? e.message : '保存失败') })
      .finally(() => { pending.current = false; if (active()) setBusy(false) })
  }
  async function retryRefresh() {
    if (pending.current) return
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try { await refreshAfterWrite(onSaved, () => { if (active()) setError('运营资源已保存，列表刷新失败，请重试刷新') }) }
    finally { pending.current = false; if (active()) setBusy(false) }
  }
  return <Space orientation="vertical" className="full-width">
    <fieldset disabled={readOnly || busy} style={{ border: 0, padding: 0 }}><div className="form-grid">
      <label className="form-wide">名称<Input aria-label="名称" value={form.title} maxLength={100} onChange={e => change({ title: e.target.value })} /></label>
      <label className="form-wide">展示说明<Input.TextArea value={form.content} maxLength={255} onChange={e => change({ content: e.target.value })} /></label>
      <div className="form-wide">
        {!readOnly && <MediaPicker qrCode context={`operation.qrcode.${item ? 'update' : 'create'}`} onBusyChange={setUploading} school={school} value={form.image_ref.id || null} onChange={id => change({ image_ref: { kind: 'asset', id: id ?? '' } })} label="图片" />}
        {readOnly && item?.image_url && <img src={item.image_url} alt={item.title} style={{ maxWidth: 250 }} />}
      </div>
      <div className="form-pair">
        <label>展示时机<Select style={{width:'100%',minWidth:200}} popupMatchSelectWidth={false} value={form.popup_strategy} options={Object.entries(strategyLabels).map(([value, label]) => ({ value, label }))} onChange={popup_strategy => change({ popup_strategy })} /></label>
        {form.popup_strategy === 'interval' && <label>间隔天数<InputNumber min={1} max={365} precision={0} value={form.popup_interval_days} onChange={v => change({ popup_interval_days: Number(v) })} /></label>}
      </div>
      <div className="form-pair">
        <label>状态 <Switch checked={form.active} checkedChildren="正常" unCheckedChildren="隐藏" onChange={active => change({ active })} /></label>
        <label>展示顺序（值大优先）<InputNumber precision={0} value={form.sort_order} onChange={v => change({ sort_order: Number(v) })} /></label>
      </div>
      <div className="form-pair">
        <label>开始展示时间（本地）<LocalDateTimePicker disabled={readOnly || busy} value={localDate(form.starts_at)} onChange={value => change({ starts_at: value ? new Date(value).toISOString() : null })} /></label>
        <label>结束展示时间（本地）<LocalDateTimePicker disabled={readOnly || busy} value={localDate(form.ends_at)} onChange={value => change({ ends_at: value ? new Date(value).toISOString() : null })} /></label>
      </div>
    </div></fieldset>
    {!readOnly && <div className="form-actions form-actions-sticky">
      {error && <Alert type={written ? 'warning' : 'error'} title={error} />}
      {written && <Button loading={busy} onClick={() => void retryRefresh()}>重试刷新</Button>}
      {preview ? <Alert type="info" title={`预览：${form.title}`} description={`${form.active ? '正常' : '隐藏'}；本地时间 ${time(form.starts_at)} 至 ${time(form.ends_at)}；${strategyLabels[form.popup_strategy]}。预览不会保存，可直接保存。`} /> : null}
      <Space>
        <Button disabled={busy} onClick={() => { try { validate(); setError(''); setPreview(true) } catch (e) { setError((e as Error).message) } }}>预览效果</Button>
        <Button type="primary" loading={busy} disabled={written} onClick={save}>保存</Button>
      </Space>
    </div>}
  </Space>
}
