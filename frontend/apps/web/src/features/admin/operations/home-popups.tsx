import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LocalDateTimePicker } from '../../../shared/date-picker'
import { PaginationControls } from '../../../shared/pagination-controls'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { useSchoolPermission } from '../workspace/permissions-context'
import { operationsApi as api, type HomePopupConfiguration, type HomePopupPreview, type HomePopupRecord, type HomePopupStatistics } from './api'
import { MediaPicker } from './media-picker'

const styles = { text: '文字', poster: '海报', qrcode: '二维码' }
const strategies = { once: '本次发布仅一次', daily: '每天首次', interval: '每隔 N 天', always: '每次进入均有资格' }
const strategyLabels = { ...strategies, manual: '旧配置（不自动弹出）' }
const statuses = { draft: '草稿', hidden: '已停用', scheduled: '待生效', expired: '已过期', normal: '展示中' }
const exclusions: Record<string, string> = { ...statuses, repair: '待修复', asset_unavailable: '素材不可用' }
const eventLabels = { view: '成功展示', action_click: '动作点击', close: '关闭', asset_failure: '素材失败' }
const entryLabels = { auto: '自动弹出', announcement: '校园公告', school_group: '校园群' }
const options = <Key extends string>(labels: Record<Key, string>) => Object.entries(labels).map(([value, label]) => ({ value: value as Key, label: label as string }))
const localDate = (value: string | null) => value ? new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
const iso = (value: string) => value ? new Date(value).toISOString() : null
const legacy = (item?: HomePopupRecord) => [item?.configuration, item?.draft].every(config => !config || config.style === 'qrcode' && config.action.kind === 'none')
const title = (item: HomePopupRecord) => item.draft?.title ?? item.configuration?.title ?? ''
const status = (item: HomePopupRecord) => !item.publication ? 'draft' : !item.active ? 'hidden'
  : item.configuration?.starts_at && Date.parse(item.configuration.starts_at) > Date.now() ? 'scheduled'
    : item.configuration?.ends_at && Date.parse(item.configuration.ends_at) <= Date.now() ? 'expired' : 'normal'

export function HomePopups({ school, platformAdmin }: { school?: string; platformAdmin: boolean }) {
  const can = useSchoolPermission()
  const [defaults, setDefaults] = useState(!school)
  const [page, setPage] = useState(1), [search, setSearch] = useState(''), [filter, setFilter] = useState<string>()
  const [editing, setEditing] = useState<HomePopupRecord | null>(), [preview, setPreview] = useState<HomePopupPreview>()
  const [statistics, setStatistics] = useState<HomePopupStatistics>()
  const [previewAt, setPreviewAt] = useState(() => localDate(new Date().toISOString()))
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const scope = defaults && platformAdmin ? undefined : school
  const readOnly = defaults && !platformAdmin
  const capture = useOperationScope(`${school}:${defaults}`)
  const generic = (verb: string) => platformAdmin || can(`operation.popup.${verb}`)
  const allowed = (verb: string, row?: HomePopupRecord) => !readOnly && (generic(verb) || legacy(row) && can(`operation.qrcode.${verb}`))
  const query = useQuery({ queryKey: ['linjian', 'home-popups', school, defaults, page, search, filter],
    enabled: platformAdmin || !!school && (generic('read') || can('operation.qrcode.read')),
    queryFn: ({ signal }) => api.homePopups(scope, { page, size: 20, search, status: filter, defaults: readOnly }, signal) })

  async function run(work: () => Promise<unknown>, refresh = true) {
    if (pending.current) return
    const current = capture()
    pending.current = true; setError(''); setBusy(true)
    try {
      await work()
      if (current() && refresh) await query.refetch()
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : '请求失败')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function showPreview() {
    if (!school || !previewAt) return
    const current = capture()
    void run(async () => {
      const value = await api.previewHomePopups(school, new Date(previewAt).toISOString())
      if (current()) setPreview(value)
    }, false)
  }

  return <section>
    <Space wrap>
      <Select aria-label="配置范围" value={defaults ? 'platform' : 'school'} options={[...(school ? [{ value: 'school', label: '当前学校' }] : []), { value: 'platform', label: '平台默认' }]}
        onChange={value => { setDefaults(value === 'platform'); setPage(1); setEditing(undefined); setPreview(undefined); setStatistics(undefined); setError('') }} />
      <Input aria-label="名称查询" placeholder="按名称查询" value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} />
      <Select aria-label="展示状态" placeholder="全部状态" style={{ width: 130 }} allowClear value={filter} options={options(statuses)} onChange={value => { setFilter(value); setPage(1) }} />
      {allowed('create') && <Button type="primary" onClick={() => setEditing(null)}>新建弹窗</Button>}
      {school && <><LocalDateTimePicker value={previewAt} onChange={setPreviewAt} /><Button loading={busy} disabled={!previewAt} onClick={showPreview}>预览校园公告</Button></>}
    </Space>
    {(error || query.error) && <Alert type="error" title={error || query.error?.message} />}
    <Table<HomePopupRecord> rowKey="id" scroll={{ x: 850 }} loading={query.isFetching} pagination={false} dataSource={query.data?.items ?? []} columns={[
      { title: '名称', render: (_, item) => title(item) },
      { title: '样式', render: (_, item) => styles[(item.draft ?? item.configuration)?.style ?? 'text'] },
      { title: '状态', render: (_, item) => <Space><Tag>{item.needs_repair ? '待修复' : statuses[status(item)]}</Tag>{item.publication && item.draft ? <Tag>有待发布草稿</Tag> : null}</Space> },
      { title: '展示频率', render: (_, item) => {
        const strategy = (item.configuration ?? item.draft)?.strategy
        return strategy ? strategyLabels[strategy] : '—'
      } },
      { title: '操作', render: (_, item) => <Space wrap>
        <Button type="link" onClick={() => setEditing(item)}>{allowed('update', item) ? '编辑' : '查看'}</Button>
        {item.publication && !readOnly && <Button type="link" disabled={busy} onClick={() => {
          const current = capture()
          void run(async () => {
            const value = await api.homePopupStatistics(scope, item.id)
            if (current()) setStatistics(value)
          }, false)
        }}>统计</Button>}
        {item.publication && !item.needs_repair && allowed('update', item) && <Button type="link" disabled={busy} onClick={() => void run(() => api.setHomePopupVisibility(scope, item.id, item.revision, !item.active))}>{item.active ? '停用' : '恢复'}</Button>}
        {allowed('delete', item) && <Button type="link" danger disabled={busy} onClick={() => {
          const current = capture()
          Modal.confirm({ title: `删除「${title(item)}」？`, content: '删除后停止展示，历史统计保留。', onOk: () => current() ? run(() => api.deleteHomePopup(scope, item.id, item.revision)) : undefined })
        }}>删除</Button>}
      </Space> },
    ]} />
    <PaginationControls page={page} more={query.data?.page?.has_more} busy={query.isFetching} subject="首页运营弹窗" change={setPage} />
    {editing !== undefined && <Editor key={`${scope}:${editing?.id ?? 'new'}`} school={scope} item={editing ?? undefined}
      generic={generic(editing ? 'update' : 'create')} canEdit={editing ? allowed('update', editing) : allowed('create')}
      canPublish={editing ? allowed('update', editing) || !editing.publication && allowed('create', editing) : allowed('create')}
      onChange={() => void query.refetch()} onClose={() => setEditing(undefined)} />}

    <Modal open={!!preview} title="校园公告候选" onCancel={() => setPreview(undefined)} footer={null}>
      <p>按无展示历史预览，实际自动弹出还取决于设备上的频率记录。</p>
      {preview && <>
        <ol>{preview.items.map(item => <li key={item.id}>{item.title} · {item.school_id ? '本校' : '平台默认'} · {strategyLabels[item.strategy]}</li>)}</ol>
        {preview.items.length > 1 && <Alert type="info" title="同期有多条有效记录，每次进入最多自动弹出一条。" />}
        {preview.excluded.length > 0 && <ul>{preview.excluded.map(item => <li key={item.id}>{item.title} · {exclusions[item.reason] ?? item.reason}</li>)}</ul>}
      </>}
    </Modal>
    <Modal open={!!statistics} title="弹窗统计" width={720} onCancel={() => setStatistics(undefined)} footer={null}>
      {statistics?.started_at && <p>最早事件记录于 {new Date(statistics.started_at).toLocaleString()}。原群二维码统计沿用原有口径。</p>}
      <Table rowKey={item => `${item.publication}:${item.school_id}:${item.entry}:${item.event_type}`} dataSource={statistics?.items ?? []} columns={[
        { title: '发布版本', dataIndex: 'publication' },
        { title: '观看学校', dataIndex: 'school_id' },
        { title: '入口', render: (_, item) => entryLabels[item.entry] },
        { title: '事件', render: (_, item) => eventLabels[item.event_type] },
        { title: '次数', dataIndex: 'total' },
      ]} />
    </Modal>
  </section>
}

function Editor({ school, item, generic, canEdit, canPublish, onChange, onClose }: {
  school?: string; item?: HomePopupRecord; generic: boolean; canEdit: boolean; canPublish: boolean; onChange: () => void; onClose: () => void
}) {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const [record, setRecord] = useState(item)
  const [config, setConfig] = useState<HomePopupConfiguration>(() => item?.draft ?? item?.configuration ?? {
    style: generic ? 'text' : 'qrcode', title: '', content: '', image_asset_id: null, alt: '', action_label: '', action: { kind: 'none' },
    priority: 0, sort_order: 0, starts_at: null, ends_at: null, strategy: 'daily', interval_days: 1,
  })
  const [dirty, setDirty] = useState(!item), [uploading, setUploading] = useState(false), [busy, setBusy] = useState(false)
  const [remind, setRemind] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [postSearch, setPostSearch] = useState(''), [preview, setPreview] = useState(false)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const pending = useRef(false)
  const capture = useOperationScope(school ?? 'platform')
  const update = (change: Partial<HomePopupConfiguration>) => { setConfig(value => ({ ...value, ...change })); setDirty(true); setMessage('') }
  const context = record ? 'operation.popup.update' : 'operation.popup.create'
  const action = config.action.kind === 'none' ? 'none' : config.action.page
  const postId = config.action.kind === 'internal_page' ? config.action.object_id : undefined
  const verb = record ? 'update' : 'create'
  const artwork = `${generic ? 'operation.popup' : 'operation.qrcode'}.${verb}`
  const artworkRoot = school ? `/api/v1/schools/${school}` : '/api/v1/platform'
  const posts = useQuery({ queryKey: ['linjian', 'popup-post-options', school, context, postSearch], enabled: !!school && action === 'post' && generic && canEdit,
    queryFn: ({ signal }) => api.postOptions(school!, context, postSearch, signal) })

  async function write(publish: boolean) {
    if (pending.current || uploading) return
    pending.current = true; setBusy(true); setError(''); setMessage('')
    const current = capture()
    try {
      const saved = publish && record ? await api.publishHomePopup(school, record.id, record.revision, remind)
        : await api.saveHomePopup(school, record?.revision ?? 0, config, record?.id)
      if (!current()) return
      setRecord(saved); setDirty(false); setRemind(false); setMessage(publish ? '已发布' : '草稿已保存'); onChange()
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : '提交失败')
    } finally { pending.current = false; if (current()) setBusy(false) }
  }

  function close() {
    if (pending.current || uploading) return
    if (dirty && canEdit && !globalThis.confirm('放弃未保存的修改？')) return
    onClose()
  }

  return <Drawer open size="large" onClose={close} title={item ? canEdit ? '编辑运营弹窗' : '查看运营弹窗' : '新增运营弹窗'} footer={<div ref={setFooter} />}>
    {error && <Alert type="error" title={error} />}
    {message && <Alert type="success" title={message} />}
    <Form layout="vertical" disabled={!canEdit || busy}>
      <Form.Item label="内容样式"><Select aria-label="内容样式" value={config.style} disabled={!generic || !canEdit} options={options(styles)} onChange={style => update({ style, image_asset_id: null })} /></Form.Item>
      <Form.Item label="标题" required><Input aria-label="标题" value={config.title} maxLength={100} onChange={event => update({ title: event.target.value })} /></Form.Item>
      <Form.Item label="正文" required={config.style === 'text'}><Input.TextArea aria-label="正文" rows={4} maxLength={2000} value={config.content} onChange={event => update({ content: event.target.value })} /></Form.Item>
      {config.style !== 'text' && <Form.Item label={config.style === 'qrcode' ? '二维码图片' : '海报图片'} required>
        <MediaPicker school={school} context={canEdit ? artwork : `${generic ? 'operation.popup' : 'operation.qrcode'}.read`}
          label={config.style === 'qrcode' ? '二维码图片' : '海报图片'} value={config.image_asset_id} qrCode={config.style === 'qrcode'}
          disabled={!canEdit || busy} onChange={image_asset_id => update({ image_asset_id })} onBusyChange={setUploading} />
      </Form.Item>}
      {config.style === 'poster' && <Form.Item label="替代文字" required><Input aria-label="替代文字" maxLength={255} value={config.alt} onChange={event => update({ alt: event.target.value })} /></Form.Item>}
      <Form.Item label="站内动作"><Select aria-label="站内动作" value={action} disabled={!generic || !canEdit}
        options={[{ value: 'none', label: '无' }, ...(school ? [{ value: 'post', label: '打开本校公开帖子' }] : [])]}
        labelRender={({ value, label }) => value === 'feed' ? '旧配置（首页）' : label}
        onChange={value => update({ action: value === 'post' ? { kind: 'internal_page', page: 'post' } : { kind: 'none' } })} /></Form.Item>
      {action === 'post' && <Form.Item label="公开帖子" required><Select aria-label="公开帖子" showSearch filterOption={false} onSearch={setPostSearch} value={postId ?? undefined}
        options={(posts.data?.items ?? []).map(post => ({ value: post.id, label: post.display_label }))}
        onChange={object_id => update({ action: { kind: 'internal_page', page: 'post', object_id } })} /></Form.Item>}
      {action !== 'none' && <Form.Item label="按钮文字"><Input aria-label="按钮文字" maxLength={32} value={config.action_label} onChange={event => update({ action_label: event.target.value })} /></Form.Item>}
      <Space wrap align="start">
        <Form.Item label="展示频率">
          <Select aria-label="展示频率" style={{ width: 180 }} value={config.strategy} options={options(strategies)}
            labelRender={({ value, label }) => value === 'manual' ? strategyLabels.manual : label}
            onChange={strategy => update({ strategy })} />
        </Form.Item>
        {config.strategy === 'interval' && <Form.Item label="间隔天数"><InputNumber aria-label="间隔天数" min={1} max={365} precision={0} value={config.interval_days} onChange={value => update({ interval_days: value ?? 1 })} /></Form.Item>}
        <Form.Item label="优先级"><InputNumber aria-label="优先级" precision={0} value={config.priority} onChange={value => update({ priority: value ?? 0 })} /></Form.Item>
        <Form.Item label="排序值"><InputNumber aria-label="排序值" precision={0} value={config.sort_order} onChange={value => update({ sort_order: value ?? 0 })} /></Form.Item>
        <Form.Item label="开始时间"><LocalDateTimePicker value={localDate(config.starts_at)} onChange={value => update({ starts_at: iso(value) })} /></Form.Item>
        <Form.Item label="结束时间"><LocalDateTimePicker value={localDate(config.ends_at)} onChange={value => update({ ends_at: iso(value) })} /></Form.Item>
      </Space>
    </Form>
    {footer && createPortal(<div className="drawer-actions">
      <Button disabled={busy || uploading} onClick={close}>{canEdit ? '取消' : '关闭'}</Button>
      <Button onClick={() => setPreview(true)}>预览弹窗</Button>
      {canEdit && <Button disabled={!dirty || uploading} loading={busy} onClick={() => void write(false)}>保存草稿</Button>}
      {canPublish && record?.draft && <>
        {!!record.publication && <Checkbox checked={remind} onChange={event => setRemind(event.target.checked)}>再次提醒</Checkbox>}
        <Button type="primary" disabled={dirty || uploading} loading={busy} onClick={() => setConfirmPublish(true)}>发布</Button>
      </>}
    </div>, footer)}
    <Modal open={confirmPublish} title={`发布「${config.title}」？`} okText="确认" cancelText="取消"
      confirmLoading={busy} onCancel={() => setConfirmPublish(false)} onOk={() => {
        setConfirmPublish(false)
        void write(true)
      }} />
    <Modal open={preview} footer={null} title={config.title || '弹窗预览'} onCancel={() => setPreview(false)}>
      <p style={{ whiteSpace: 'pre-wrap' }}>{config.content}</p>
      {config.image_asset_id && <img style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain' }}
        src={`${artworkRoot}/resource-artwork/${config.image_asset_id}${school ? `?context=${encodeURIComponent(canEdit ? artwork : artwork.replace(/\.(create|update)$/, '.read'))}` : ''}`} alt={config.alt || config.title} />}
      {action !== 'none' && <Button disabled>{config.action_label || '查看详情'}</Button>}
    </Modal>
  </Drawer>
}
