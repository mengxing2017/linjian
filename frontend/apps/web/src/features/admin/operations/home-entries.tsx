import { RequiredLabel } from '../../../shared/required-label'
import { useContext, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Dropdown, Empty, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag } from 'antd'
import { SchoolPermissionsContext } from '../workspace/permissions-context'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { ApiError, operationsApi, type HomeEntryAction, type HomeEntryCarousel, type HomeEntryDisplay, type HomeEntryDisplayStatus, type HomeEntryIcon, type HomeEntryInput, type HomeEntryManagement, type IconTone, type IconVisual } from './api'
import { MediaPicker } from './media-picker'
import { IconTonePicker, OperationIcon } from './operation-icon'
import { shortLinkProblem } from './short-link'
import './home-entries.css'

const actions = { image: '查看图片', internal_page: '帖子详情', mini_program: '其他小程序' }
const statuses: Record<HomeEntryDisplayStatus, { label: string; color?: string }> = {
  not_displayed: { label: '未展示' }, scheduled: { label: '待开始', color: 'gold' }, displaying: { label: '展示中', color: 'green' },
  unavailable: { label: '目标不可用', color: 'orange' }, ended: { label: '已结束' },
}
type Panel =
  | { kind: 'create' | 'edit' | 'delete'; revision: number; item: HomeEntryInput }
  | { kind: 'order'; revision: number; ids: string[] }
  | { kind: 'carousel'; revision: number; settings: HomeEntryCarousel }
  | { kind: 'preview'; at: string }
const inputTime = (value: string | null) => value ? new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0,16) : ''
const isoTime = (value: string) => value ? `${value}:00+08:00` : null
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试'
const fresh = (): HomeEntryInput => ({ id:crypto.randomUUID(), title:'', icon_key:'star', promoted:false, active:false, starts_at:null, ends_at:null, action:{ kind:'image', asset_id:null, description:'' } })
const initialAction = (kind: HomeEntryAction['kind']): HomeEntryAction => kind === 'image' ? { kind, asset_id:null, description:'' }
  : kind === 'internal_page' ? { kind, page:'post', object_id:null } : { kind, short_link:'' }
const legacyHome = (item: HomeEntryInput) => item.action.kind === 'internal_page' && item.action.page === 'feed'

function iconImage(icon?: HomeEntryIcon, tone?: IconTone | null, visual?: IconVisual) {
  const legacy = icon && <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={icon.svg_path} /></svg>
  return <OperationIcon visual={visual ?? icon?.icon_visual} tone={tone} legacy={legacy} />
}
function problem(item: HomeEntryInput) {
  if (!item.title.trim() || [...item.title.trim()].length > 8) return '名称须为 1–8 个字符'
  if (item.starts_at && item.ends_at && Date.parse(item.starts_at) >= Date.parse(item.ends_at)) return '结束时间必须晚于开始时间'
  if (item.action.kind === 'mini_program') return shortLinkProblem(item.action.short_link, item.active)
  if (!item.active) return ''
  if (legacyHome(item)) return '请重新选择点击动作，首页目标已停用'
  if (item.action.kind === 'image' && !item.action.asset_id) return '请上传展示图片'
  if (item.action.kind === 'internal_page' && item.action.page === 'post' && !item.action.object_id) return '请选择目标帖子'
  return ''
}

export function HomeEntryManagement({ school }: { school: string }) {
  const { platform } = useContext(SchoolPermissionsContext)
  if (!platform) return <Alert type="warning" title="首页快捷入口仅限平台管理员管理" />
  return <HomeEntryEditor key={school} school={school} />
}

function HomeEntryEditor({ school }: { school: string }) {
  const setDirty = useUnsavedChanges()
  const cache = useQueryClient()
  const configKey = ['linjian', 'home-entry-config', school]
  const config = useQuery({ queryKey: configKey, queryFn: ({ signal }) => operationsApi.homeEntries(school, signal), refetchInterval: 30_000 })
  const catalog = useQuery({ queryKey: ['linjian', 'home-entry-icons', school], queryFn: () => operationsApi.homeEntryIcons(school) })
  const [panel, setPanel] = useState<Panel>()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [dirty, setPanelDirty] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const pending = useRef(false)
  const snapshot = config.data
  const list = snapshot?.config
  const icons = catalog.data?.items ?? []
  const at = panel?.kind === 'preview' ? isoTime(panel.at) : null
  const preview = useQuery({
    queryKey: ['linjian', 'home-entry-preview', school, list?.revision, at],
    queryFn: ({ signal }) => operationsApi.previewHomeEntries(school, list!, at!, signal),
    enabled: Boolean(at && list), retry: false,
  })
  useEffect(() => {
    setDirty(dirty || uploading || busy)
    return () => setDirty(false)
  }, [dirty, uploading, busy, setDirty])

  function open(next: Panel) {
    setError('')
    setNotice('')
    setPanelDirty(false)
    setPanel(next)
  }
  function close() {
    if (busy || uploading || (dirty && !globalThis.confirm('放弃本次未保存的修改？'))) return
    setPanel(undefined)
    setPanelDirty(false)
    setError('')
  }
  function update(next: Panel) {
    setPanel(next)
    setPanelDirty(true)
  }
  async function refresh() {
    const result = await config.refetch()
    if (result.isError || !result.data) return false
    const current = result.data.config
    setPanel(value => {
      if (!value || value.kind === 'preview') return value
      if (value.kind === 'order') {
        const latest = current.items.map(item => item.id)
        const ids = [...value.ids.filter(id => latest.includes(id)), ...latest.filter(id => !value.ids.includes(id))]
        return { ...value, revision: current.revision, ids }
      }
      if (value.kind === 'edit') {
        const latest = current.items.find(item => item.id === value.item.id)
        if (latest) return { ...value, item: { ...value.item, active: latest.active }, revision: current.revision }
      }
      return { ...value, revision: current.revision }
    })
    setNeedsRefresh(false)
    return true
  }
  async function write(request: () => Promise<HomeEntryManagement>, success: string) {
    if (pending.current || needsRefresh) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await request()
      await cache.cancelQueries({ queryKey: configKey, exact: true })
      cache.setQueryData<HomeEntryManagement>(configKey, current => current && current.config.revision > saved.config.revision ? current : saved)
      setPanel(undefined)
      setPanelDirty(false)
      setNotice(success)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        const refreshed = await refresh()
        setNeedsRefresh(!refreshed)
        setError(refreshed ? '配置已被更新，请核对最新数据后重试。' : '配置已被更新，重新载入失败。')
      } else {
        setError(message(failure))
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  function save() {
    if (!panel || busy || uploading || needsRefresh) return
    switch (panel.kind) {
      case 'create':
      case 'edit': {
        const { item, revision } = panel
        const input = item.action.kind === 'mini_program'
          ? { ...item, action: { ...item.action, short_link: item.action.short_link.trim() } }
          : item
        const issue = problem(input)
        if (issue) { setError(issue); return }
        if (panel.kind === 'create') void write(() => operationsApi.createHomeEntry(school, revision, input), '入口已保存，当前已停止')
        else void write(() => operationsApi.editHomeEntry(school, revision, input), '入口已保存')
        break
      }
      case 'order': void write(() => operationsApi.orderHomeEntries(school, panel.revision, panel.ids), '顺序已保存'); break
      case 'carousel': void write(() => operationsApi.saveHomeEntryCarousel(school, panel.revision, panel.settings), '轮播设置已保存'); break
      case 'delete': void write(() => operationsApi.deleteHomeEntry(school, panel.item.id, panel.revision), '入口已删除'); break
    }
  }
  function move(delta: number, id: string) {
    if (panel?.kind !== 'order' || busy) return
    const ids = [...panel.ids]
    const index = ids.indexOf(id)
    const destination = index + delta
    if (index < 0 || destination < 0 || destination >= ids.length) return
    ids.splice(index, 1)
    ids.splice(destination, 0, id)
    update({ ...panel, ids })
  }
  const errorAlert = error && <Alert type="error" showIcon title={error} action={needsRefresh &&
    <Button disabled={busy} onClick={() => void refresh().then(ok => { if (ok) setError('请核对最新数据后重试。') })}>重新载入</Button>} />
  if (!snapshot || !list) return config.isError
    ? <Alert type="error" title={message(config.error)} action={<Button onClick={() => void config.refetch()}>重试</Button>} />
    : <p>加载中…</p>

  const rows = list.items.map((item, index) => ({ item, order: index + 1 })).filter(({ item }) =>
    item.title.includes(search.trim()) && (filter === 'all' || item.active === (filter === 'on')))
  const blocked = busy || needsRefresh
  const titles = { create: '新增快捷入口', edit: '编辑快捷入口', order: '调整顺序', carousel: '轮播设置', preview: '首页预览', delete: '删除快捷入口' }
  return <section className="home-entry-management">
    <p className="home-entry-hint">新增入口保存后默认停止。启用后按设置的展示时间显示在小程序首页。</p>
    {!panel && errorAlert}
    <div className="home-entry-card">
      <div className="home-entry-toolbar">
        <Space wrap>
          <Input aria-label="搜索入口名称" placeholder="搜索入口名称" allowClear value={search} onChange={event => setSearch(event.target.value)} />
          <Select aria-label="筛选启用状态" value={filter} onChange={setFilter} options={[{ value: 'all', label: '全部启用状态' }, { value: 'on', label: '已启用' }, { value: 'off', label: '已停止' }]} />
        </Space>
        <Space wrap>
          <Button disabled={blocked || list.items.length < 2} onClick={() => open({ kind: 'order', revision: list.revision, ids: list.items.map(item => item.id) })}>调整顺序</Button>
          <Button disabled={blocked} onClick={() => open({ kind: 'carousel', revision: list.revision, settings: list.carousel })}>轮播设置</Button>
          <Button disabled={blocked} onClick={() => open({ kind: 'preview', at: inputTime(snapshot.server_time) })}>首页预览</Button>
          <Button type="primary" disabled={blocked || list.items.length >= 100} onClick={() => open({ kind: 'create', revision: list.revision, item: fresh() })}>新增入口</Button>
        </Space>
      </div>
      <Table rowKey={({ item }) => item.id} dataSource={rows} pagination={false} scroll={{ x: 850 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={list.items.length ? '没有符合筛选条件的入口' : '暂无入口，可点击「新增入口」添加'} /> }}
        columns={[
          { title: '顺序', dataIndex: 'order', width: 65 },
          { title: '快捷入口', render: (_, { item }) => <Space>{iconImage(icons.find(icon => icon.key === item.icon_key), item.icon_tone)}<strong>{item.title}</strong>{item.promoted && <Tag color="gold">推广</Tag>}</Space> },
          { title: '点击动作', render: (_, { item }) => legacyHome(item) ? '首页目标已停用' : actions[item.action.kind] },
          { title: '启用状态', render: (_, { item }) => <Tag color={item.active ? 'green' : undefined}>{item.active ? '已启用' : '已停止'}</Tag> },
          { title: '展示状态', render: (_, { item }) => {
            const state = statuses[snapshot.display_statuses?.[item.id]]
            return state ? <Tag color={state.color}>{state.label}</Tag> : '—'
          } },
          { title: '展示时间（北京时间）', render: (_, { item }) => <div>{inputTime(item.starts_at).replace('T', ' ') || '不限开始'}<br /><small>{inputTime(item.ends_at).replace('T', ' ') || '不限结束'}</small></div> },
          { title: '操作', width: 185, render: (_, { item }) => <Space size={0}>
            <Button type="link" size="small" disabled={blocked} onClick={() => open({ kind: 'edit', revision: list.revision, item })}>编辑</Button>
            <Button type="link" size="small" disabled={blocked} onClick={() => void write(() => operationsApi.setHomeEntryStatus(school, item.id, list.revision, !item.active), item.active ? '入口已停止' : '入口已启用')}>{item.active ? '停止' : '启用'}</Button>
            {!item.active && <Dropdown menu={{ items: [{ key: 'delete', label: '删除', danger: true, onClick: () => open({ kind: 'delete', revision: list.revision, item }) }] }} trigger={['click']} disabled={blocked}>
              <Button type="link" size="small" disabled={blocked} aria-label={`更多 ${item.title}`}>更多</Button>
            </Dropdown>}
          </Space> },
        ]} />
      <p className="home-entry-summary">显示 {rows.length} 条，共 {list.items.length} 条</p>
    </div>
    <div role="status" className="home-entry-notice">{notice}</div>
    <Drawer open={!!panel && panel.kind !== 'delete'} title={panel && titles[panel.kind]} onClose={close} destroyOnHidden
      footer={panel && <div className="home-entry-footer"><Button disabled={busy || uploading} onClick={close}>{panel.kind === 'preview' ? '关闭' : '取消'}</Button>
        {panel.kind !== 'preview' && <Button type="primary" loading={busy} disabled={uploading || needsRefresh || (panel.kind !== 'create' && !dirty)} onClick={save}>保存</Button>}</div>}>
      <div className="home-entry-editor">
        {errorAlert}
        {(panel?.kind === 'create' || panel?.kind === 'edit') && <>
          {catalog.isError && <Alert type="error" title="图标加载失败" action={<Button onClick={() => void catalog.refetch()}>重试</Button>} />}
          <fieldset disabled={busy}><EntryEditor school={school} item={panel.item} icons={icons} onChange={item => update({ ...panel, item })} onBusy={setUploading} /></fieldset>
        </>}
        {panel?.kind === 'order' && <ol className="home-entry-order">{panel.ids.map((id, index) => {
          const item = list.items.find(entry => entry.id === id)
          if (!item) return null
          return <li key={id}><span>{index + 1}. {item.title}</span><Space>
            <Button size="small" aria-label={`上移 ${item.title}`} disabled={busy || index === 0} onClick={() => move(-1, id)}>上移</Button>
            <Button size="small" aria-label={`下移 ${item.title}`} disabled={busy || index === panel.ids.length - 1} onClick={() => move(1, id)}>下移</Button>
          </Space></li>
        })}</ol>}
        {panel?.kind === 'carousel' && <>
          <label>自动轮播 <Switch aria-label="自动轮播" disabled={busy} checked={panel.settings.autoplay} onChange={autoplay => update({ ...panel, settings: { ...panel.settings, autoplay } })} /></label>
          <label>轮播间隔（秒） <InputNumber aria-label="轮播间隔" min={3} max={15} precision={0} disabled={busy} value={panel.settings.interval_seconds} onChange={value => {
            if (value && value >= 3 && value <= 15) update({ ...panel, settings: { ...panel.settings, interval_seconds: value } })
          }} /></label>
        </>}
        {panel?.kind === 'preview' && <>
          <label>预览时间（北京时间）<Input aria-label="预览时间（北京时间）" type="datetime-local" value={panel.at} onChange={event => setPanel({ ...panel, at: event.target.value })} /></label>
          {preview.isError ? <Alert type="error" title={message(preview.error)} action={<Button onClick={() => void preview.refetch()}>重试</Button>} />
            : preview.isFetching ? <p>正在加载预览…</p>
              : <EntryPreview key={at} preview={preview.data} icons={icons} />}
        </>}
      </div>
    </Drawer>
    <Modal open={panel?.kind === 'delete'} title="删除快捷入口" okText="确认删除" cancelText="取消"
      okButtonProps={{ danger: true, disabled: needsRefresh }} confirmLoading={busy} onCancel={close} onOk={save}>
      {panel?.kind === 'delete' && <p>确认删除「{panel.item.title}」？</p>}
      {panel?.kind === 'delete' && errorAlert}
    </Modal>
  </section>
}

function EntryEditor({ school, item, icons, onChange, onBusy }: { school:string; item:HomeEntryInput; icons:HomeEntryIcon[]; onChange:(item:HomeEntryInput)=>void; onBusy:(busy:boolean)=>void }) {
  const [search,setSearch] = useState(''), [group,setGroup] = useState(''), [postSearch,setPostSearch] = useState('')
  const { action } = item
  const posts = useQuery({ queryKey:['linjian','home-entry-posts',school,postSearch], queryFn:({ signal }) => operationsApi.postOptions(school,'operation.home_entry.read',postSearch,signal), enabled:action.kind === 'internal_page' && action.page === 'post' })
  const patch = (value: Partial<HomeEntryInput>) => onChange({...item,...value})
  return <div className="home-entry-editor">
    <label><RequiredLabel>入口名称</RequiredLabel><Input aria-required maxLength={8} value={item.title} onChange={event => patch({title:event.target.value})} /></label>
    <label>推广 <Switch aria-label="推广" checked={item.promoted} onChange={promoted => patch({promoted})} /></label>
    <strong>预置图标</strong><Space><Input aria-label="搜索图标" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索图标" /><Select aria-label="图标分类" value={group} style={{minWidth:120}} onChange={setGroup} options={[{value:'',label:'全部分类'},...[...new Set(icons.map(icon => icon.group))].map(value => ({value,label:value}))]} /></Space>
    <div className="home-entry-icons">{icons.filter(icon => (!group || icon.group === group) && `${icon.key} ${icon.label}`.includes(search.trim())).map(icon => <button type="button" key={icon.key} aria-pressed={item.icon_key === icon.key} onClick={() => patch({icon_key:icon.key})}>{iconImage(icon)}{icon.label}</button>)}</div>
    <IconTonePicker value={item.icon_tone} onChange={icon_tone => patch({ icon_tone })} />
    <div className="home-entry-tile" aria-label="当前入口预览">
      {iconImage(icons.find(icon => icon.key === item.icon_key), item.icon_tone)}
      <span title={item.title}>{item.title || '入口名称'}</span>
      {item.promoted && <small>推广</small>}
    </div>
    <label><RequiredLabel required={item.active && legacyHome(item)}>点击动作</RequiredLabel><Select aria-required={item.active && legacyHome(item)} aria-label="点击动作" value={legacyHome(item) ? undefined : action.kind} placeholder="请重新选择点击动作" options={Object.entries(actions).map(([value,label]) => ({ value:value as HomeEntryAction['kind'],label }))} onChange={kind => patch({action:initialAction(kind)})} /></label>
    {action.kind === 'image' && <><MediaPicker school={school} context="operation.home_entry.publish" label="展示图片" required={item.active} value={action.asset_id} onChange={asset_id => patch({action:{...action,asset_id}})} onBusyChange={onBusy} /><label>图片说明<Input.TextArea maxLength={255} value={action.description} onChange={event => patch({action:{...action,description:event.target.value}})} /></label></>}
    {legacyHome(item) && <Alert type="warning" title="首页目标已停用，请重新选择点击动作后启用。" />}
    {action.kind === 'internal_page' && action.page === 'post' && <label><RequiredLabel required={item.active}>目标帖子</RequiredLabel><Select aria-required={item.active} aria-label="目标帖子" showSearch filterOption={false} onSearch={setPostSearch} value={action.object_id ?? undefined} loading={posts.isFetching} options={(posts.data?.items ?? []).map(post => ({value:post.id,label:post.display_label}))} onChange={object_id => patch({action:{...action,object_id}})} /></label>}
    {action.kind === 'mini_program' && <label><RequiredLabel required={item.active}>微信小程序短链</RequiredLabel><Input aria-label="微信小程序短链" value={action.short_link} aria-required={item.active} onChange={event => patch({action:{...action,short_link:event.target.value}})} /><small>在目标小程序右上角「…」选择「复制链接」后粘贴。</small></label>}
    <label>开始时间（北京时间）<Input type="datetime-local" value={inputTime(item.starts_at)} onChange={event => patch({starts_at:isoTime(event.target.value)})} /></label>
    <label>结束时间（北京时间）<Input type="datetime-local" value={inputTime(item.ends_at)} onChange={event => patch({ends_at:isoTime(event.target.value)})} /></label>
  </div>
}

function EntryPreview({ preview, icons }: { preview?:HomeEntryDisplay; icons:HomeEntryIcon[] }) {
  const [page,setPage] = useState(0), [dragging,setDragging] = useState(false), start = useRef<number | undefined>(undefined)
  const pages = Math.ceil((preview?.items.length ?? 0)/3)
  useEffect(() => {
    if (pages < 2 || dragging || !preview?.carousel.autoplay) return
    const timer = window.setTimeout(() => setPage(value => (value+1)%pages),preview.carousel.interval_seconds*1000)
    return () => window.clearTimeout(timer)
  },[page,pages,preview,dragging])
  if (!pages) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={preview ? '该时段暂无可展示入口' : '请选择预览时间'} />
  const current = Math.min(page,pages-1)
  const move = (delta:number) => setPage((current+delta+pages)%pages)
  return <div className="home-entry-preview-surface"><div className="home-entry-preview" tabIndex={pages>1?0:undefined} aria-label="单行快捷入口预览" onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(event.key === 'ArrowLeft' ? -1 : 1) } }}
    onPointerDown={event => { if (pages > 1 && event.button === 0) { start.current = event.clientX; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId) } }}
    onPointerUp={event => { if (start.current !== undefined && Math.abs(event.clientX-start.current) >= 25) move(event.clientX > start.current ? -1 : 1); start.current = undefined; setDragging(false) }} onPointerCancel={() => { start.current = undefined; setDragging(false) }}>
    {preview?.items.slice(current*3,current*3+3).map(item => <div className="home-entry-tile" key={item.id}>{iconImage(icons.find(icon => icon.key === item.icon_key), undefined, item.icon_visual)}<span title={item.title}>{item.title}</span>{item.promoted && <small>推广</small>}</div>)}
  </div>{pages > 1 && <div className="home-entry-preview-pages" role="group" aria-label="快捷入口翻页">
    {Array.from({ length: pages }, (_, index) => <button key={index} type="button" aria-label={`第 ${index + 1} 页`} aria-pressed={index === current} onClick={() => setPage(index)} />)}
  </div>}</div>
}
