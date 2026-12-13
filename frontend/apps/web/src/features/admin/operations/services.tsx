import { useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, Select, Space, Switch, Table, Typography } from 'antd'
import { serviceApi, type TargetVersion, type TargetInput, type ShortcutInput, type SchoolServiceVisibility } from './api'
import { ServiceIconPicker } from './service-icon-picker'
import { useSchoolPermission } from '../workspace/permissions-context'
import { useSchools } from '../../school-context'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { useEffect } from 'react'
import { notifySuccess } from '../../../shared/notify'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
type RecordValue = Record<string, unknown> & { id?: string; revision?: number }
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败'
const entity = 'home-shortcuts'
export function OperationServices({ school }: { school?: string }) {
  const [page, setPage] = useState(1), [search, setSearch] = useState(''), [editing, setEditing] = useState<RecordValue>(), [open, setOpen] = useState(false), [error, setError] = useState('')
  const can = useSchoolPermission()
  const writable = can(`operation.shortcut.${editing?.id ? 'update' : 'create'}`)
  const query = useQuery({ queryKey: ['linjian', 'operation-services', school, entity, page, search], queryFn: ({ signal }) => serviceApi.list(school, entity, { page, size: 20, search }, signal) })
  const rows = (query.data?.items ?? []) as unknown as RecordValue[]
  const capture = useOperationScope(`${school}:${entity}`)
  const decisionPending = useRef(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  async function reload() {
    const active = capture()
    const refreshed = await refreshAfterWrite(() => query.refetch(), () => { if (active()) setError('列表刷新失败，请刷新查看') })
    if (active() && refreshed) { setNeedsRefresh(false); setError('') }
  }
  useEffect(() => { setNeedsRefresh(false); setError('') }, [school])
  async function setDisplay(row: RecordValue, field: 'active' | 'featured') {
    if (!row.id || decisionPending.current || needsRefresh) return
    const current = capture()
    decisionPending.current = true; setError('')
    try {
      await serviceApi.save(school, entity, { ...initial(row), [field]: !row[field] } as unknown as ShortcutInput, row.id)
      if (current()) await refreshAfterWrite(() => query.refetch(), () => { if (current()) { setNeedsRefresh(true); setError('状态已更新，列表刷新失败，请刷新查看') } })
    } catch (cause) { if (current()) setError(message(cause)) }
    finally { decisionPending.current = false }
  }
  async function decide(row: RecordValue,version: TargetVersion, decision: 'submit' | 'approve' | 'reject' | 'withdraw') {
    if (decisionPending.current || needsRefresh) return
    const reason = globalThis.prompt('填写审核或撤回理由')
    if (reason === null || (!reason.trim() && (decision === 'reject' || decision === 'withdraw')) || !row.id || row.revision === undefined) return
    const active = capture()
    decisionPending.current = true; setError('')
    try {
      await serviceApi.decision(row.id, row.revision, version.id, version.revision, decision, reason)
      if (!active()) return
      const success = { submit: '外部动作已提交审核', approve: '外部动作已批准', reject: '外部动作已驳回', withdraw: '外部动作已撤回' }[decision]
      notifySuccess(success)
      await refreshAfterWrite(() => query.refetch(), () => { if (active()) { setNeedsRefresh(true); setError(`${success}，列表刷新失败，请刷新查看`) } })
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { decisionPending.current = false }
  }
  return <section><h2>首页与更多服务</h2>
    <Space wrap><Input.Search aria-label="搜索服务配置" placeholder="搜索" value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} />
      {(can(`operation.shortcut.create`)) && <Button type="primary" onClick={() => { setEditing(undefined); setOpen(true) }}>新增服务入口</Button>}
      <Button onClick={() => void reload()}>刷新</Button>
    </Space>
    {(error || query.error) && <Alert type="error" title={error || query.error?.message} />}
    <Table<RecordValue> rowKey={row => String(row.id)} dataSource={rows.slice(0, 20)} loading={query.isFetching} pagination={false} expandable={(!school)?{expandedRowRender:row=><TargetHistory versions={(row.versions as TargetVersion[] | undefined) ?? []}/>} : undefined} columns={[
      { title: '名称', render: (_, row) => String(row.title ?? row.name ?? '') },
      { title: '状态', render: (_, row) => row.active ? '已启用' : '已停用' },
      { title: '首页精选', render: (_, row) => can('operation.shortcut.update') ? <Switch aria-label={`${row.title}首页精选`} checked={Boolean(row.featured)} onChange={() => void setDisplay(row, 'featured')} /> : row.featured ? '是' : '否' },
      { title: '操作', fixed: 'right', render: (_, row) => <Space wrap>
        <Button onClick={() => { setEditing(row); setOpen(true) }}>{can(`operation.shortcut.update`) ? '编辑' : '查看'}</Button>
        {can('operation.shortcut.update') && <Button onClick={() => void setDisplay(row, 'active')}>{row.active ? '停用' : '启用'}</Button>}
        {!school && ((row.versions as TargetVersion[] | undefined) ?? []).filter(version => version.id === row.target_version_id).map(version => <Space key={version.id}>
          {version.state === 'draft' && <Button onClick={() => void decide(row, version, 'submit')}>提交审核</Button>}
          {version.state === 'pending' && <><Button onClick={() => void decide(row, version, 'approve')}>批准</Button><Button danger onClick={() => void decide(row, version, 'reject')}>驳回</Button></>}
          {['approved', 'pending'].includes(version.state) && <Button danger onClick={() => void decide(row, version, 'withdraw')}>撤回</Button>}
        </Space>)}
        {can(`operation.shortcut.delete`) && <Button danger onClick={() => { if (!globalThis.confirm('确认删除此配置？')) return; void serviceApi.remove(school, entity, String(row.id), Number(row.revision)).then(() => query.refetch()).catch(cause => setError(message(cause))) }}>删除</Button>}
      </Space> },
    ]} />
    <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button><span>第 {page} 页</span><Button disabled={rows.length <= 20} onClick={() => setPage(page + 1)}>下一页</Button></Space>
    {school && can('operation.shortcut.preview') && <SchoolServices school={school} />}
    {open && <Drawer open size="large" title="服务入口" onClose={() => setOpen(false)}><ServiceEditor key={`${school}:${entity}:${editing?.id ?? 'new'}`} school={school} item={editing} readOnly={!writable} saved={async () => { const active = capture(); setOpen(false); const result = await query.refetch(); if (active() && result.error) setError('操作已完成，列表刷新失败，请刷新查看') }} /></Drawer>}
  </section>
}
function initial(item?: RecordValue): RecordValue {
  if (item) return Object.fromEntries(['revision','title','subtitle','badge','image_ref','note','action','active','featured','sort_order','starts_at','ends_at'].map(key => [key, item[key]]))
  return { revision: 0, title: '', subtitle: '', badge: '', image_ref: { kind: 'builtin', name: 'service' }, note: null, action: { kind: 'none' }, active: false, featured: false, sort_order: 0, starts_at: null, ends_at: null }
}
type ScopeMode = 'all' | 'selected' | undefined
type Field = 'title' | 'icon' | 'action' | 'page' | 'post' | 'appId' | 'path' | 'provider' | 'scope' | 'schools'

function validateFields(form: RecordValue, scope: ScopeMode, school?: string) {
  const errors: Partial<Record<Field, string>> = {}
  const title = String(form.title ?? '').trim()
  if (!title) errors.title = '请填写入口名称'
  else if (Array.from(title).length > 40) errors.title = '入口名称不能超过 40 字'
  if (!(form.image_ref as ShortcutInput['image_ref'] | undefined)?.name) errors.icon = '请选择服务图标'
  const action = form.action as ShortcutInput['action']
  if (action.kind === 'none') errors.action = '请选择点击后打开的去向'
  if (action.kind === 'internal_page') {
    if (action.page !== 'feed' && !(school && action.page === 'post')) errors.page = '请选择目标页面'
    else if (action.page === 'post' && !action.object_id) errors.post = '请选择目标帖子'
  }
  if (action.kind === 'external') {
    const { config } = action
    if (school || config.action.kind !== 'mini_program') errors.action = '请选择支持的跳转方式'
    else {
      if (!/^wx[0-9a-fA-F]{16}$/.test(config.action.app_id.trim())) errors.appId = '请填写有效的小程序 AppID'
      const path = config.action.path.trim()
      if (!path.startsWith('pages/') || new TextEncoder().encode(path).length > 1024 || /[#\\\n\r]|\.\./.test(path)) errors.path = '请填写有效的目标页面路径'
      const provider = config.provider.trim()
      if (!provider) errors.provider = '请填写服务提供方'
      else if (Array.from(provider).length > 2000) errors.provider = '服务提供方不能超过 2000 字'
      if (!scope) errors.scope = '请选择适用学校'
      else if (scope === 'selected' && !config.school_ids?.length) errors.schools = '至少选一所学校'
      else if (scope === 'selected' && (config.school_ids?.length ?? 0) > 200) errors.schools = '最多选择 200 所学校'
    }
  }
  return errors
}

function fieldFeedback(prefix: string, errors: Partial<Record<Field, string>>) {
  const props = (field: Field) => ({ 'aria-invalid': !!errors[field], 'aria-describedby': errors[field] ? `${prefix}-${field}` : undefined, status: errors[field] ? 'error' as const : undefined })
  const hint = (field: Field) => errors[field] && <Typography.Text id={`${prefix}-${field}`} type="danger" role="alert">{errors[field]}</Typography.Text>
  return { props, hint }
}

function ServiceEditor({ school, item, readOnly, saved }: { school?: string; item?: RecordValue; readOnly: boolean; saved: () => Promise<void> }) {
  const [written, setWritten] = useState(false)
  const [form, setForm] = useState<RecordValue>(() => initial(item)), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [scopeMode, setScopeMode] = useState<ScopeMode>(() => {
    const action = form.action as ShortcutInput['action']
    return action.kind !== 'external' ? undefined : action.config.school_ids === null ? 'all' : 'selected'
  })
  const prefix = useId()
  const validation = validateFields(form, scopeMode, school)
  const feedback = fieldFeedback(prefix, submitted ? validation : {})
  const schools=useSchools(), setDirty=useUnsavedChanges()
  const pending = useRef(false)
  const capture = useOperationScope(`${school}:${entity}:${item?.id ?? 'new'}`)
  useEffect(()=>{setDirty(false);return()=>setDirty(false)},[setDirty])
  const patch = (value: Record<string, unknown>) => { setDirty(true); setError(''); setForm(previous => ({ ...previous, ...value })) }
  async function save() {
    if (pending.current || written || readOnly || busy) return
    setSubmitted(true)
    setError('')
    if (Object.keys(validation).length) return
    const action = form.action as ShortcutInput['action']
    const title = String(form.title ?? '').trim()
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try {
      const payload = { ...form, title, note: String(form.note ?? '').trim() || null } as unknown as ShortcutInput
      if (action.kind === 'external' && action.config.action.kind === 'mini_program') {
        const { config } = action
        const destination = action.config.action
        payload.action = { kind: 'external', config: { ...config, provider: config.provider.trim(), action: { ...destination, app_id: destination.app_id.trim(), path: destination.path.trim() } } }
      }
      await serviceApi.save(school, entity, payload, item?.id)
      if (!active()) return
      setWritten(true)
      setDirty(false)
      notifySuccess(`服务入口${item?.id ? '已保存' : '已创建'}`)
      await refreshAfterWrite(saved, () => { if (active()) setError('配置已保存，列表刷新失败，请关闭编辑并刷新查看') })
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { if (active()) { pending.current = false; setBusy(false) } }
  }
  return <Space orientation="vertical" className="full-width"><fieldset disabled={readOnly || busy} style={{ border: 0 }}>
    <p>带 * 为必填</p><div className="form-grid">
      <label>{required('入口名称')}<Input aria-label="入口名称" required maxLength={40} {...feedback.props('title')} value={String(form.title ?? '')} onChange={event => patch({ title: event.target.value })} />{feedback.hint('title')}</label>
      <ServiceIconPicker label="服务图标" value={(form.image_ref as ShortcutInput['image_ref'] | undefined)?.name} feedback={feedback.props('icon')} hint={feedback.hint('icon')} onChange={name => patch({ image_ref: { kind: 'builtin', name } })} />
      <ShortcutActionEditor action={form.action as ShortcutInput['action']} schools={schools.data ?? []} school={school} scopeMode={scopeMode} setScopeMode={setScopeMode} feedback={feedback} change={action => patch({ action })} />
      <label className="form-wide">后台备注<Input.TextArea aria-label="后台备注" maxLength={1000} value={String(form.note ?? '')} onChange={event => patch({ note: event.target.value })} /></label>
    </div></fieldset>{error && <Alert type={written ? 'warning' : 'error'} title={error} />}
    {!readOnly && <Button type="primary" loading={busy} disabled={written} onClick={() => void save()}>保存</Button>}
    {written && error && <Button onClick={() => void refreshAfterWrite(saved, () => setError('配置已保存，列表刷新失败，请关闭编辑并刷新查看'))}>重试刷新</Button>}</Space>
}
function TargetHistory({versions}:{versions:TargetVersion[]}) {
  return <Space orientation="vertical" className="full-width">{versions.map((version,index)=><details key={version.id}><summary>版本 {version.version_number} · {version.state} · {version.content_digest}</summary>
    {([{ key: 'provider', label: '服务提供方' }, { key: 'school_ids', label: '适用学校' }, { key: 'action', label: '跳转目标' }] as const).map(({key, label})=><p key={key}><strong>{label}{index+1<versions.length&&JSON.stringify(version.config[key])!==JSON.stringify(versions[index+1].config[key])?'（已变化）':''}</strong>：{key === 'school_ids' && version.config[key] === null ? '全部学校' : typeof version.config[key]==='string'?String(version.config[key]):JSON.stringify(version.config[key])}</p>)}
    <Table rowKey="id" pagination={false} dataSource={version.reviews} columns={[{title:'时间',dataIndex:'created_at'},{title:'审核人',dataIndex:'actor_id'},{title:'动作',dataIndex:'decision'},{title:'理由',dataIndex:'reason'}]}/>
  </details>)}</Space>
}
const required = (label: string) => <>{label}<span aria-hidden="true"> *</span></>

function ShortcutActionEditor({ action, school, schools, scopeMode, setScopeMode, feedback, change }: { action: ShortcutInput['action']; school?: string; schools: {id:string;name:string}[]; scopeMode: ScopeMode; setScopeMode: (mode: ScopeMode) => void; feedback: ReturnType<typeof fieldFeedback>; change: (action: ShortcutInput['action']) => void }) {
  const config = action.kind === 'external' ? action.config : undefined
  const destination = config?.action.kind === 'mini_program' ? config.action : undefined
  const [postSearch, setPostSearch] = useState('')
  const selectingPost = action.kind === 'internal_page' && action.page === 'post'
  const posts = useQuery({ queryKey: ['linjian', 'service-post-options', school, postSearch, selectingPost ? action.object_id : null], enabled: !!school && selectingPost, queryFn: () => serviceApi.postOptions(school!, postSearch, selectingPost ? action.object_id : null) })
  const update = (patch: Partial<TargetInput>) => { if (config) change({ kind: 'external', config: { ...config, ...patch } }) }
  return <>
    <label>{required('点击后打开')}<Select aria-label="点击后打开" aria-required {...feedback.props('action')} value={action.kind === 'none' ? undefined : action.kind} options={[{ value: 'internal_page', label: '站内页面' }, ...(!school ? [{ value: 'external', label: '第三方小程序' }] : [])]}
      onChange={kind => { setScopeMode(undefined); setPostSearch(''); change(kind === 'internal_page' ? { kind, page: 'feed', object_id: null } : { kind: 'external', config: { school_ids: [], promoted: false, provider: '', purpose: '', disclosure: '', contact: '', complaint: '', action: { kind: 'mini_program', app_id: '', path: '' } } }) }} />{feedback.hint('action')}</label>
    {action.kind === 'internal_page' && <label>{required('目标页面')}<Select aria-label="目标页面" aria-required {...feedback.props('page')} value={action.page}
      options={[{ value: 'feed', label: '论坛首页' }, ...(school ? [{ value: 'post', label: '帖子详情' }] : [])]}
      onChange={page => { setPostSearch(''); change({ ...action, page, object_id: null }) }} />{feedback.hint('page')}</label>}
    {selectingPost && <label>{required('目标帖子')}<Select aria-label="目标帖子" aria-required {...feedback.props('post')} showSearch filterOption={false} onSearch={setPostSearch} loading={posts.isFetching} value={action.object_id ?? undefined}
      notFoundContent={posts.isError ? '帖子加载失败' : '没有可选帖子'} options={posts.data?.items.map(post => ({ value: post.id, label: post.title }))}
      onChange={object_id => change({ ...action, object_id })} />{feedback.hint('post')}</label>}
    {config && destination && <>
      <label>{required('小程序 AppID')}<Input aria-label="小程序 AppID" required {...feedback.props('appId')} value={destination.app_id} onChange={event => update({ action: { ...destination, app_id: event.target.value } })} />{feedback.hint('appId')}</label>
      <label>{required('目标页面路径')}<Input aria-label="目标页面路径" required {...feedback.props('path')} value={destination.path} onChange={event => update({ action: { ...destination, path: event.target.value } })} />{feedback.hint('path')}</label>
      <label>{required('服务提供方')}<Input aria-label="服务提供方" required {...feedback.props('provider')} value={config.provider} onChange={event => update({ provider: event.target.value })} />{feedback.hint('provider')}</label>
      <label>{required('适用学校')}<Select aria-label="适用学校" aria-required {...feedback.props('scope')} value={scopeMode}
        options={[{ value: 'all', label: '全部学校' }, { value: 'selected', label: '指定学校' }]}
        onChange={scope => { setScopeMode(scope); update({ school_ids: scope === 'all' ? null : [] }) }} />{feedback.hint('scope')}</label>
      {scopeMode === 'selected' && <label>{required('选择学校')}<Select aria-label="选择学校" aria-required {...feedback.props('schools')} mode="multiple" value={config.school_ids ?? []}
        options={schools.map(value => ({ value: value.id, label: value.name }))} onChange={school_ids => update({ school_ids })} />{feedback.hint('schools')}</label>}
    </>}
  </>
}
function SchoolServices({ school }: { school: string }) {
  const can = useSchoolPermission()
  const [error, setError] = useState(''), [page, setPage] = useState(1)
  const pending = useRef(false)
  const capture = useOperationScope(school)
  const query = useQuery({ queryKey: ['linjian', 'school-service-visibility', school, page], queryFn: () => serviceApi.listVisibility(school, { page, size: 20 }) })
  async function change(row: SchoolServiceVisibility) {
    if (pending.current || !query.data) return
    const active = capture()
    pending.current = true; setError('')
    try {
      await serviceApi.setVisibility(school, row.id, row.revision, query.data.token, !row.visible)
      if (active()) {
        notifySuccess('服务展示状态已更新')
        await refreshAfterWrite(() => query.refetch(), () => { if (active()) setError('服务已更新，列表刷新失败，请刷新查看') })
      }
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { pending.current = false }
  }
  return <section><h3>平台入口的本校可见性</h3>
    {(error || query.error) && <Alert type="error" title={error || query.error?.message} />}
    <Table<SchoolServiceVisibility> rowKey="id" dataSource={query.data?.items ?? []} loading={query.isFetching} pagination={false} columns={[
      { title: '入口', dataIndex: 'title' }, { title: '状态', render: (_, row) => row.hidden_reason ?? '可见' },
      { title: '操作', render: (_, row) => can('operation.shortcut.update') && row.can_change &&
        <Button onClick={() => void change(row)}>{row.visible ? '在本校隐藏' : '在本校显示'}</Button> },
    ]} />
    <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button><Button disabled={!query.data?.has_more} onClick={() => setPage(page + 1)}>下一页</Button></Space>
  </section>
}
