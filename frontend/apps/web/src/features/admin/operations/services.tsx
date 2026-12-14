import { formatAdminDateTime } from '../../../shared/format-date'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Dropdown, Input, Radio, Select, Space, Switch, Table, Tag, Typography, type MenuProps } from 'antd'
import { AdminPageTabs } from '../admin-page-tabs'
import { serviceApi, type TargetVersion, type ShortcutInput, type SchoolServiceVisibility } from './api'
import { ServiceIconPicker } from './service-icon-picker'
import { IconTonePicker } from './operation-icon'
import { ServiceTagManager, useCreateServiceTag, useServiceTags } from './service-tags'
import { SchoolPermissionsContext, useSchoolPermission } from '../workspace/permissions-context'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { useSchools } from '../../school-context'
import { notifySuccess } from '../../../shared/notify'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import './service-editor.css'
import './service-list.css'
type RecordValue = Record<string, unknown> & { id?: string; revision?: number }
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败'
const entity = 'home-shortcuts'
const pageSize = 20
const reviewLabels: Record<TargetVersion['state'], string> = { draft: '待提交', pending: '待审核', approved: '已批准', rejected: '已驳回', withdrawn: '已撤回' }
export function OperationServices({ school }: { school?: string }) {
  return <ServiceLists key={school ?? 'platform'} school={school} />
}

function ServiceLists({ school }: { school?: string }) {
  const can = useSchoolPermission()
  const { platform } = useContext(SchoolPermissionsContext)
  const [tab, setTab] = useState('owned')
  const [tagsOpen, setTagsOpen] = useState(false)
  const showTabs = !!school && can('operation.shortcut.preview')
  const active = showTabs ? tab : 'owned'
  return <section>
    {(!school || platform) && <Button onClick={() => setTagsOpen(true)}>服务分类标签</Button>}
    {tagsOpen && <ServiceTagManager close={() => setTagsOpen(false)} />}
    {showTabs ? <AdminPageTabs activeKey={active} onChange={setTab} items={[
      { key: 'owned', label: '本校入口', children: <OwnedServices school={school} active={active === 'owned'} /> },
      { key: 'visibility', label: '平台入口显隐', children: school && <SchoolServices school={school} active={active === 'visibility'} /> },
    ]} /> : <OwnedServices school={school} active />}
  </section>
}

function useServicePagination(active: boolean, empty: boolean, page: number, setPage: (value: number) => void) {
  useEffect(() => {
    if (active && empty && page > 1) setPage(page - 1)
  }, [active, empty, page, setPage])
}

function ServicePagination({ page, setPage, disabled, hasMore }: { page: number; setPage: (value: number) => void; disabled: boolean; hasMore: boolean }) {
  return <Space>
    <Button disabled={disabled || page === 1} onClick={() => setPage(page - 1)}>上一页</Button>
    <span>第 {page} 页</span>
    <Button disabled={disabled || !hasMore} onClick={() => setPage(page + 1)}>下一页</Button>
  </Space>
}

function useServiceListWrites(scope: string, refetch: () => Promise<unknown>) {
  const capture = useOperationScope(scope)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [error, setError] = useState('')

  async function reload() {
    if (pending.current) return
    const current = capture()
    setError('')
    const refreshed = await refreshAfterWrite(refetch, () => { if (current()) setError('列表刷新失败，请重试') })
    if (current() && refreshed) setNeedsRefresh(false)
  }

  async function run(write?: () => Promise<unknown>, success?: string) {
    if (pending.current || needsRefresh) return
    const current = capture()
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await write?.()
      if (!current()) return
      if (success) notifySuccess(success)
      await refreshAfterWrite(refetch, () => {
        if (current()) {
          setNeedsRefresh(true)
          setError(`${success ?? '操作已完成'}，列表刷新失败，请刷新查看`)
        }
      })
    } catch (cause) {
      if (!current()) return
      if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) {
        setNeedsRefresh(true)
        setError('记录已变更，请刷新列表后重试')
      } else setError(message(cause))
    } finally {
      pending.current = false
      if (current()) setBusy(false)
    }
  }

  return { busy, needsRefresh, error, reload, run }
}

function OwnedServices({ school, active }: { school?: string; active: boolean }) {
  const [page, setPage] = useState(1), [search, setSearch] = useState(''), [editing, setEditing] = useState<RecordValue>(), [open, setOpen] = useState(false)
  const can = useSchoolPermission()
  const { platform } = useContext(SchoolPermissionsContext)
  const canReview = !school || platform
  const writable = can(`operation.shortcut.${editing?.id ? 'update' : 'create'}`)
  const query = useQuery({ queryKey: ['linjian', 'operation-services', school, entity, page, search], enabled: active, queryFn: ({ signal }) => serviceApi.list(school, entity, { page, size: pageSize, search }, signal) })
  const rows = (query.data?.items ?? []) as unknown as RecordValue[]
  const writes = useServiceListWrites(`${school}:${entity}`, query.refetch)
  const writeDisabled = writes.busy || writes.needsRefresh || query.isFetching || query.isError
  useServicePagination(active, query.isSuccess && !query.isFetching && rows.length === 0, page, setPage)

  async function setDisplay(row: RecordValue, field: 'active' | 'featured') {
    if (!row.id || writeDisabled) return
    await writes.run(() => serviceApi.save(school, entity, { ...initial(row), [field]: !row[field] } as unknown as ShortcutInput, row.id))
  }
  async function decide(row: RecordValue, version: TargetVersion, decision: 'submit' | 'approve' | 'reject' | 'withdraw') {
    if (writeDisabled || !row.id || row.revision === undefined) return
    const reason = globalThis.prompt('填写审核或撤回理由')
    if (reason === null || (!reason.trim() && (decision === 'reject' || decision === 'withdraw'))) return
    const args = [row.id, row.revision, version.id, version.revision, decision, reason] as const
    const success = { submit: '外部动作已提交审核', approve: '外部动作已批准', reject: '外部动作已驳回', withdraw: '外部动作已撤回' }[decision]
    await writes.run(() => school ? serviceApi.decision(...args, school) : serviceApi.decision(...args), success)
  }
  const name = school ? '本校入口' : '平台入口'
  const canEdit = can('operation.shortcut.update')
  const currentVersion = (row: RecordValue) => (row.versions as TargetVersion[] | undefined)?.find(version => version.id === row.target_version_id)
  return <section className="service-list-panel">
    <Space wrap><Input aria-label={`搜索${name}`} placeholder={`搜索${name}`} value={search} disabled={writes.busy} onChange={event => { setSearch(event.target.value); setPage(1) }} />
      <Button disabled={writes.busy || query.isFetching} onClick={() => void writes.reload()}>刷新</Button>
      {can('operation.shortcut.create') && <Button type="primary" disabled={writeDisabled} onClick={() => { setEditing(undefined); setOpen(true) }}>新增服务入口</Button>}
    </Space>
    {(writes.error || query.error) && <Alert type="error" title={writes.error || query.error?.message} />}
    <Table<RecordValue> rowKey={row => String(row.id)} dataSource={rows.slice(0, pageSize)} loading={query.isFetching} pagination={false} scroll={{ x: 820 }}
      locale={{ emptyText: query.isFetching || query.isError ? null : search.trim() ? `没有匹配的${name}，请调整关键词。` : `暂无${name}` }}
      expandable={{ rowExpandable: row => !!(row.versions as TargetVersion[] | undefined)?.length, expandedRowRender: row => <TargetHistory versions={(row.versions as TargetVersion[] | undefined) ?? []} /> }} columns={[
      { title: '入口名称', render: (_, row) => String(row.title ?? row.name ?? '') },
      { title: '跳转类型', render: (_, row) => {
        const kind = (row.action as ShortcutInput['action'] | undefined)?.kind
        return kind === 'internal_page' ? '站内页面' : kind === 'external' ? '第三方小程序' : '—'
      } },
      { title: '启用状态', render: (_, row) => <Tag color={row.active ? 'success' : undefined}>{row.active ? '已启用' : '已停用'}</Tag> },
      { title: '审核状态', render: (_, row) => { const version = currentVersion(row); return version ? <Tag>{reviewLabels[version.state]}</Tag> : '—' } },
      { title: '首页精选', render: (_, row) => canEdit ? <Switch aria-label={`${row.title}首页精选`} disabled={writeDisabled} checked={Boolean(row.featured)} onChange={() => void setDisplay(row, 'featured')} /> : row.featured ? '是' : '否' },
      { title: '操作', render: (_, row) => {
        const version = currentVersion(row)
        const menu: NonNullable<MenuProps['items']> = []
        if (canEdit) menu.push({ key: 'active', label: row.active ? '停用' : '启用', onClick: () => void setDisplay(row, 'active') })
        if (version && canReview && version.state === 'pending') menu.push({ key: 'reject', label: '驳回', danger: true, onClick: () => void decide(row, version, 'reject') })
        if (version && canReview && (version.state === 'approved' || version.state === 'pending')) menu.push({ key: 'withdraw', label: '撤回', danger: true, onClick: () => void decide(row, version, 'withdraw') })
        const { id, revision } = row
        if (can('operation.shortcut.delete') && id && revision !== undefined) menu.push({ key: 'delete', label: '删除', danger: true, onClick: () => {
          if (!writeDisabled && globalThis.confirm('确认删除此配置？')) void writes.run(() => serviceApi.remove(school, entity, id, revision), '服务入口已删除')
        } })
        return <Space wrap>
          {version?.state === 'draft' && canEdit && <Button disabled={writeDisabled} onClick={() => void decide(row, version, 'submit')}>提交审核</Button>}
          {version?.state === 'pending' && canReview && <Button disabled={writeDisabled} onClick={() => void decide(row, version, 'approve')}>批准</Button>}
          <Button disabled={canEdit && writeDisabled} onClick={() => { setEditing(row); setOpen(true) }}>{canEdit ? '编辑' : '查看'}</Button>
          {menu.length > 0 && <Dropdown trigger={['click']} disabled={writeDisabled} menu={{ items: menu }}><Button disabled={writeDisabled}>更多</Button></Dropdown>}
        </Space>
      } },
    ]} />
    <ServicePagination page={page} setPage={setPage} disabled={writes.busy || query.isFetching} hasMore={rows.length > pageSize} />
    {open && <ServiceEditor key={editing?.id ?? 'new'} school={school} item={editing} readOnly={!writable} close={() => setOpen(false)} saved={async () => { setOpen(false); await writes.run() }} />}
  </section>
}
function initial(item?: RecordValue): RecordValue {
  if (item) return Object.fromEntries(['revision','title','subtitle','badge','image_ref','icon_tone','note','action','active','featured','sort_order','starts_at','ends_at','category_tag_id'].map(key => [key, item[key]]))
  return { revision: 0, title: '', subtitle: '', badge: '', image_ref: { kind: 'builtin', name: 'service' }, note: null, action: { kind: 'none' }, active: false, featured: false, sort_order: 0, starts_at: null, ends_at: null }
}
type Field = 'title' | 'icon' | 'action' | 'page' | 'post' | 'shortLink'

function validateFields(form: RecordValue, school?: string) {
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
    const link = action.config.action.short_link?.trim() ?? ''
    const nativeLink = /^#小程序:\/\/([\s\S]+)\/([A-Za-z0-9_-]+)$/.exec(link)
    if (!link) errors.shortLink = '请粘贴微信小程序短链'
    else if (Array.from(link).length > 4096 || /\p{Cc}/u.test(link) || !(/^mp:\/\/[A-Za-z0-9_-]+$/.test(link) || nativeLink?.[1].trim())) errors.shortLink = '请粘贴从微信小程序菜单复制的短链'
  }
  return errors
}

function fieldFeedback(prefix: string, errors: Partial<Record<Field, string>>) {
  const errorId = (field: Field) => errors[field] ? `${prefix}-${field}-error` : undefined
  const aria = (field: Field, help?: string) => ({ 'aria-invalid': !!errors[field], 'aria-describedby': [errorId(field), help].filter(Boolean).join(' ') || undefined })
  const props = (field: Field, help?: string) => ({ ...aria(field, help), status: errors[field] ? 'error' as const : undefined })
  const hint = (field: Field) => errors[field] && <Typography.Text id={errorId(field)} type="danger" role="alert">{errors[field]}</Typography.Text>
  return { aria, props, hint }
}

function ServiceEditor({ school, item, readOnly, saved, close }: { school?: string; item?: RecordValue; readOnly: boolean; saved: () => Promise<void>; close: () => void }) {
  const schools = useSchools()
  const { platform } = useContext(SchoolPermissionsContext)
  const tags = useServiceTags(school)
  const createServiceTag = useCreateServiceTag(school)
  const [form, setForm] = useState<RecordValue>(() => initial(item)), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [submitCount, setSubmitCount] = useState(0)
  const [tagName, setTagName] = useState<string>()
  const [tagBusy, setTagBusy] = useState(false)
  const [tagError, setTagError] = useState('')
  const prefix = useId()
  const formElement = useRef<HTMLFormElement>(null)
  const dirty = useRef(false)
  const written = useRef(false)
  const validation = validateFields(form, school)
  const feedback = fieldFeedback(prefix, submitCount > 0 ? validation : {})
  const setDirty=useUnsavedChanges()
  const pending = useRef(false)
  const capture = useOperationScope(`${school}:${entity}:${item?.id ?? 'new'}`)
  useEffect(()=>{setDirty(false);return()=>setDirty(false)},[setDirty])
  useEffect(() => {
    if (submitCount === 0) return
    const invalid = formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
    const control = invalid?.getAttribute('role') === 'radiogroup' ? invalid.querySelector('input') : invalid
    control?.focus()
  }, [submitCount])
  const patch = (value: Record<string, unknown>) => { dirty.current = true; setDirty(true); setError(''); setForm(previous => ({ ...previous, ...value })) }
  function requestClose() {
    if (tagBusy) return
    if (!dirty.current || globalThis.confirm('有未保存的修改，确定放弃并关闭吗？')) close()
  }
  async function addCategory() {
    const name = tagName?.trim()
    if (!name || pending.current || readOnly || (school && !platform)) return
    const active = capture()
    pending.current = true
    setTagBusy(true)
    setTagError('')
    try {
      const tag = await createServiceTag(name)
      if (!active()) return
      patch({ category_tag_id: tag.id })
      setTagName(undefined)
    } catch (cause) {
      if (active()) setTagError(message(cause))
    } finally {
      if (active()) {
        pending.current = false
        setTagBusy(false)
      }
    }
  }
  async function save() {
    if (pending.current || written.current || readOnly || busy) return
    setSubmitCount(previous => previous + 1)
    setError('')
    if (Object.keys(validation).length) return
    const action = form.action as ShortcutInput['action']
    const title = String(form.title ?? '').trim()
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try {
      const payload = { ...form, title, note: String(form.note ?? '').trim() || null } as unknown as ShortcutInput
      if (action.kind === 'external' && action.config.action.kind === 'mini_program') {
        const destination = action.config.action
        payload.action = { kind: 'external', config: { action: { kind: 'mini_program', short_link: destination.short_link.trim() } } }
      }
      await serviceApi.save(school, entity, payload, item?.id)
      if (!active()) return
      written.current = true
      dirty.current = false
      setDirty(false)
      const previousAction = item?.action as ShortcutInput['action'] | undefined
      const needsReview = payload.action.kind === 'external' && (previousAction?.kind !== 'external' || payload.action.config.action.short_link !== previousAction.config.action.short_link)
      notifySuccess(needsReview ? '已保存，请在列表提交审核' : `服务入口${item?.id ? '已保存' : '已创建'}`)
      await saved()
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { if (active()) { pending.current = false; setBusy(false) } }
  }
  const schoolName = schools.data?.find(entry => entry.id === school)?.name
  const title = readOnly ? '查看服务入口' : item?.id ? '编辑服务入口' : '新增服务入口'
  const action = form.action as ShortcutInput['action']
  const previous = item?.action as ShortcutInput['action'] | undefined
  return <Drawer open size="large" title={<><div className="service-editor-scope">{school ? schoolName ?? '学校工作台' : '平台工作台'}</div>{title}</>} onClose={requestClose}
    footer={<div className="service-editor-footer">
      {error && <Alert type="error" title={error} />}
      <Space><Button onClick={requestClose}>{readOnly ? '关闭' : '取消'}</Button>
        {!readOnly && <Button type="primary" htmlType="submit" form={prefix} loading={busy} disabled={written.current || tagBusy}>保存</Button>}</Space>
    </div>}>
    <form id={prefix} ref={formElement} noValidate onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset disabled={readOnly || busy} className="service-editor-fields">
        <section className="service-editor-section" aria-labelledby={`${prefix}-basics`}>
          <h3 id={`${prefix}-basics`}>基本信息</h3>
          <div className="service-editor-pair">
            <label className="service-editor-field">{required('入口名称')}<Input aria-label="入口名称" placeholder="例如：校园图书馆" required maxLength={40} {...feedback.props('title')} value={String(form.title ?? '')} onChange={event => patch({ title: event.target.value })} />{feedback.hint('title')}</label>
            <ServiceIconPicker label="服务图标" value={(form.image_ref as ShortcutInput['image_ref'] | undefined)?.name} tone={form.icon_tone as ShortcutInput['icon_tone']} title={String(form.title ?? '')} external={action.kind === 'external'} feedback={feedback.props('icon')} hint={feedback.hint('icon')} disabled={readOnly || busy} onChange={name => patch({ image_ref: { kind: 'builtin', name } })} />
          </div>
          <IconTonePicker value={form.icon_tone as ShortcutInput['icon_tone']} disabled={readOnly || busy} onChange={icon_tone => patch({ icon_tone })} />
          <label className="service-editor-field"><span className="service-editor-label">服务分类（可选）</span>
            <Select aria-label="服务分类" placeholder="未分类" allowClear showSearch={{ optionFilterProp: 'label' }} loading={tags.isFetching} disabled={readOnly || busy || tagBusy || tags.isError}
              value={typeof form.category_tag_id === 'string' ? form.category_tag_id : undefined}
              options={(tags.data?.items ?? []).filter(tag => !tag.archived || tag.id === item?.category_tag_id).map(tag => ({ value: tag.id, label: tag.archived ? `${tag.name}（已归档）` : tag.name, disabled: tag.archived }))}
              onChange={value => patch({ category_tag_id: value ?? null })} />
            {tags.isError && <Button type="link" onClick={() => void tags.refetch()}>分类加载失败，重试</Button>}
          </label>
          {!readOnly && (!school || platform) && (tagName === undefined ? (
            <Button htmlType="button" disabled={busy} onClick={() => setTagName('')}>新增分类</Button>
          ) : (
            <div className="service-editor-field">
              <label className="service-editor-field"><span className="service-editor-label">新分类名称</span>
                <Input value={tagName} maxLength={20} disabled={busy || tagBusy} placeholder="输入新分类名称"
                  onChange={event => { setTagName(event.target.value); setTagError('') }}
                  onPressEnter={event => {
                    if (event.nativeEvent.isComposing) return
                    event.preventDefault()
                    void addCategory()
                  }} />
              </label>
              {tagError && <Alert type="error" title={tagError} />}
              <Space>
                <Button htmlType="button" type="primary" disabled={!tagName.trim() || busy} loading={tagBusy} onClick={() => void addCategory()}>创建并选中</Button>
                <Button htmlType="button" disabled={tagBusy} onClick={() => { setTagName(undefined); setTagError('') }}>取消新增</Button>
              </Space>
            </div>
          ))}
        </section>
        <section className="service-editor-section" aria-labelledby={`${prefix}-action`}>
          <ShortcutActionEditor action={action} school={school} disabled={readOnly || busy} prefix={prefix} feedback={feedback} change={next => patch({ action: next })} />
          {previous?.kind === 'external' && action.kind === 'external' && <Typography.Text type="secondary">更换短链后需重新提交审核。</Typography.Text>}
        </section>
        <section className="service-editor-section">
          <label className="service-editor-field"><span className="service-editor-label">后台备注（可选）</span><Input.TextArea aria-label="后台备注" placeholder="仅后台可见，不展示给学生" maxLength={1000} value={String(form.note ?? '')} onChange={event => patch({ note: event.target.value })} /></label>
        </section>
      </fieldset>
    </form>
  </Drawer>
}
function TargetHistory({versions}:{versions:TargetVersion[]}) {
  return <Space orientation="vertical" className="full-width">{versions.map((version,index)=><details key={version.id}><summary>版本 {version.version_number} · {reviewLabels[version.state]}</summary>
    <p><strong>微信小程序短链{index+1<versions.length&&version.config.action.short_link!==versions[index+1].config.action.short_link?'（已变化）':''}</strong>：{version.config.action.short_link}</p>
    <Table rowKey="id" pagination={false} dataSource={version.reviews} columns={[{title:'时间',render:(_,row)=>formatAdminDateTime(row.created_at)},{title:'审核人',dataIndex:'actor_id'},{title:'动作',dataIndex:'decision'},{title:'理由',dataIndex:'reason'}]}/>
  </details>)}</Space>
}
const required = (label: string) => <span className="service-editor-label">{label}<Typography.Text type="danger" aria-hidden="true">*</Typography.Text></span>

function ShortcutActionEditor({ action, school, disabled, prefix, feedback, change }: { action: ShortcutInput['action']; school?: string; disabled: boolean; prefix: string; feedback: ReturnType<typeof fieldFeedback>; change: (action: ShortcutInput['action']) => void }) {
  const destination = action.kind === 'external' ? action.config.action : undefined
  const [postSearch, setPostSearch] = useState('')
  const selectingPost = action.kind === 'internal_page' && action.page === 'post'
  const selectedPost = selectingPost ? action.object_id : null
  const keyword = postSearch.trim()
  const posts = useQuery({ queryKey: ['linjian', 'service-post-options', school, keyword, selectedPost], enabled: !!school && selectingPost, placeholderData: keepPreviousData, queryFn: () => serviceApi.postOptions(school!, keyword, selectedPost) })
  const selectedLabel = posts.data?.items.find(post => post.id === selectedPost)?.display_label
  return <>
    <h3 id={`${prefix}-action`}>{required('点击后打开')}</h3>
    <Radio.Group role="radiogroup" aria-labelledby={`${prefix}-action`} aria-required {...feedback.aria('action')} name={`${prefix}-destination`} className="service-editor-choices" disabled={disabled} value={action.kind === 'none' ? undefined : action.kind}
      onChange={event => { setPostSearch(''); change(event.target.value === 'internal_page' ? { kind: 'internal_page', page: 'feed', object_id: null } : { kind: 'external', config: { action: { kind: 'mini_program', short_link: '' } } }) }}>
      <Radio value="internal_page">站内页面</Radio><Radio value="external">第三方小程序</Radio>
    </Radio.Group>{feedback.hint('action')}
    {action.kind === 'internal_page' && <label className="service-editor-field">{required('目标页面')}<Select aria-label="目标页面" aria-required disabled={disabled} {...feedback.props('page')} value={action.page}
      options={[{ value: 'feed', label: '论坛首页' }, ...(school ? [{ value: 'post', label: '帖子详情' }] : [])]}
      onChange={page => { setPostSearch(''); change({ ...action, page, object_id: null }) }} />{feedback.hint('page')}</label>}
    {selectingPost && <label className="service-editor-field">{required('目标帖子')}<Select aria-label="目标帖子" aria-required disabled={disabled} {...feedback.props('post')} showSearch filterOption={false} searchValue={postSearch} onSearch={setPostSearch} loading={posts.isFetching} value={selectedPost ?? undefined}
      placeholder="搜索帖子标题或正文" labelRender={() => selectedLabel || (posts.isFetching ? '正在加载帖子…' : posts.isError ? '帖子加载失败' : '原目标帖子已不可选')}
      notFoundContent={posts.isFetching ? '正在搜索…' : posts.isError ? '帖子加载失败' : '没有可选帖子'} options={posts.isPlaceholderData ? [] : posts.data?.items.map(post => ({ value: post.id, label: post.display_label }))}
      onChange={object_id => { setPostSearch(''); change({ ...action, object_id }) }} />{feedback.hint('post')}</label>}
    {destination && <label className="service-editor-field">{required('微信小程序短链')}<Input aria-label="微信小程序短链" required {...feedback.props('shortLink', `${prefix}-short-link-help`)} value={destination.short_link ?? ''} onChange={event => change({ kind: 'external', config: { action: { kind: 'mini_program', short_link: event.target.value } } })} />{feedback.hint('shortLink')}<Typography.Text id={`${prefix}-short-link-help`} type="secondary">在目标小程序右上角「…」选择「复制链接」后粘贴。</Typography.Text></label>}
  </>
}
function SchoolServices({ school, active }: { school: string; active: boolean }) {
  const can = useSchoolPermission()
  const [page, setPage] = useState(1), [search, setSearch] = useState('')
  const query = useQuery({ queryKey: ['linjian', 'school-service-visibility', school, page, search], enabled: active, queryFn: () => serviceApi.listVisibility(school, { page, size: pageSize, search }) })
  const rows = query.data?.items ?? []
  const writes = useServiceListWrites(`visibility:${school}`, query.refetch)
  const writeDisabled = writes.busy || writes.needsRefresh || query.isFetching || query.isError
  useServicePagination(active, query.isSuccess && !query.isFetching && rows.length === 0, page, setPage)
  async function change(row: SchoolServiceVisibility) {
    const token = query.data?.token
    if (writeDisabled || !row.can_change || !token) return
    await writes.run(() => serviceApi.setVisibility(school, row.id, row.revision, token, !row.visible), '本校显示状态已更新')
  }
  return <section className="service-list-panel">
    <Space wrap><Input aria-label="搜索平台入口名称" placeholder="搜索平台入口名称" value={search} disabled={writes.busy} onChange={event => { setSearch(event.target.value); setPage(1) }} />
      <Button disabled={writes.busy || query.isFetching} onClick={() => void writes.reload()}>刷新</Button>
    </Space>
    {(writes.error || query.error) && <Alert type="error" title={writes.error || query.error?.message} />}
    <Table<SchoolServiceVisibility> rowKey="id" dataSource={rows} loading={query.isFetching} pagination={false} scroll={{ x: 500 }}
      locale={{ emptyText: query.isFetching || query.isError ? null : search.trim() ? '没有匹配的平台入口，请调整关键词。' : '暂无平台入口' }} columns={[
      { title: '平台入口名称', dataIndex: 'title' },
      { title: '本校显示状态', render: (_, row) => <Space wrap>
        <Tag color={row.visible ? 'success' : undefined}>{row.visible ? '本校可见' : row.can_change ? '本校已隐藏' : '不可显示'}</Tag>
        {!row.visible && !row.can_change && row.hidden_reason && <Typography.Text type="secondary">{row.hidden_reason}</Typography.Text>}
      </Space> },
      { title: '操作（仅本校）', render: (_, row) => can('operation.shortcut.update') && row.can_change
        ? <Button disabled={writeDisabled} onClick={() => void change(row)}>{row.visible ? '在本校隐藏' : '在本校显示'}</Button> : '—' },
    ]} />
    <ServicePagination page={page} setPage={setPage} disabled={writes.busy || query.isFetching} hasMore={!!query.data?.has_more} />
  </section>
}
