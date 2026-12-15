import { useContext, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Empty, Input, InputNumber, Select, Space, Switch, Tag } from 'antd'
import { SchoolPermissionsContext } from '../workspace/permissions-context'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { ApiError, operationsApi, type HomeEntryAction, type HomeEntryConfig, type HomeEntryDisplay, type HomeEntryIcon, type HomeEntryInput, type IconTone, type IconVisual } from './api'
import { MediaPicker } from './media-picker'
import { IconTonePicker, OperationIcon } from './operation-icon'
import { shortLinkProblem } from './short-link'
import './home-entries.css'

const actions = { image:'查看图片', internal_page:'本小程序页面', mini_program:'其他小程序' }
const inputTime = (value: string | null) => value ? new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0,16) : ''
const isoTime = (value: string) => value ? `${value}:00+08:00` : null
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试'
const fresh = (): HomeEntryInput => ({ id:crypto.randomUUID(), title:'', icon_key:'star', promoted:false, active:true, starts_at:null, ends_at:null, action:{ kind:'image', asset_id:null, description:'' } })
const initialAction = (kind: HomeEntryAction['kind']): HomeEntryAction => kind === 'image' ? { kind, asset_id:null, description:'' }
  : kind === 'internal_page' ? { kind, page:'post', object_id:null } : { kind, short_link:'' }
const legacyHome = (item: HomeEntryInput) => item.action.kind === 'internal_page' && item.action.page === 'feed'
const retireHome = (item: HomeEntryInput) => legacyHome(item) && item.active ? { ...item, active:false } : item

function iconImage(icon?: HomeEntryIcon, tone?: IconTone | null, visual?: IconVisual) {
  const legacy = icon && <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={icon.svg_path} /></svg>
  return <OperationIcon visual={visual ?? icon?.icon_visual} tone={tone} legacy={legacy} />
}
function problem(item: HomeEntryInput) {
  if (!item.title.trim() || [...item.title.trim()].length > 8) return '名称须为 1–8 个字符'
  if (item.starts_at && item.ends_at && Date.parse(item.starts_at) >= Date.parse(item.ends_at)) return '结束时间必须晚于开始时间'
  if (item.action.kind === 'mini_program') return shortLinkProblem(item.action.short_link, item.active)
  if (!item.active) return ''
  if (item.action.kind === 'image' && !item.action.asset_id) return '请上传展示图片'
  if (item.action.kind === 'internal_page' && item.action.page === 'post' && !item.action.object_id) return '请选择目标帖子'
  return ''
}

export function HomeEntryManagement({ school }: { school: string }) {
  const { platform } = useContext(SchoolPermissionsContext)
  if (!platform) return <Alert type="warning" title="首页快捷入口仅限平台管理员管理" />
  return <HomeEntryEditor school={school} />
}

function HomeEntryEditor({ school }: { school: string }) {
  const setDirty = useUnsavedChanges()
  const cache = useQueryClient()
  const configKey = ['linjian','home-entry-config',school]
  const config = useQuery({ queryKey:configKey, queryFn:() => operationsApi.homeEntries(school),
    select: result => ({ ...result, config: { ...result.config, items: result.config.items.map(retireHome) } }),
  })
  const catalog = useQuery({ queryKey:['linjian','home-entry-icons',school], queryFn:() => operationsApi.homeEntryIcons(school) })
  const [draft,setDraft] = useState<HomeEntryConfig>(), [editing,setEditing] = useState<HomeEntryInput>()
  const [at,setAt] = useState(''), [preview,setPreview] = useState<HomeEntryDisplay>(), [error,setError] = useState(''), [editorError,setEditorError] = useState('')
  const [busy,setBusy] = useState(false), [uploading,setUploading] = useState(false), [conflict,setConflict] = useState(false)
  const dragging = useRef<number | undefined>(undefined), previewTurn = useRef(0)
  const list = draft ?? config.data?.config
  const icons = catalog.data?.items ?? []
  const findIcon = (key: string) => icons.find(icon => icon.key === key)
  const previewAt = at || inputTime(config.data?.server_time ?? new Date().toISOString())
  useEffect(() => { setDirty(!!draft || !!editing); return () => setDirty(false) },[draft,editing,setDirty])
  function update(value: HomeEntryConfig) { previewTurn.current++; setPreview(undefined); setDraft(value) }
  function reorder(index: number, to: number) {
    if (!list || busy || index === to || to < 0 || to >= list.items.length) return
    const items = [...list.items]; const [item] = items.splice(index,1); items.splice(to,0,item); update({...list,items})
  }
  async function showPreview() {
    if (!list) return
    const turn = ++previewTurn.current
    setError('')
    try {
      const result = await operationsApi.previewHomeEntries(school,list,isoTime(previewAt) ?? new Date().toISOString())
      if (turn === previewTurn.current) setPreview(result)
    } catch (failure) { if (turn === previewTurn.current) setError(message(failure)) }
  }
  async function publish() {
    if (!list || busy || conflict) return
    const invalid = list.items.find(item => problem(item))
    if (invalid) { setError(`${invalid.title}：${problem(invalid)}`); return }
    setBusy(true); setError('')
    try {
      const saved = await operationsApi.publishHomeEntries(school,list)
      await cache.cancelQueries({ queryKey:configKey })
      cache.setQueryData(configKey,saved)
      setDraft(undefined)
      setPreview(undefined)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) { setConflict(true); setError('版本已变化，请重新载入后再编辑') }
      else setError(message(failure))
    } finally { setBusy(false) }
  }
  async function reload() {
    const result = await config.refetch()
    if (!result.isSuccess) return
    setConflict(false); setDraft(undefined); setError(''); setPreview(undefined)
  }
  function edit(item: HomeEntryInput) { setEditorError(''); setEditing(item) }
  function saveEntry() {
    if (!editing || !list || uploading) return
    const errorText = problem(editing)
    if (errorText) { setEditorError(errorText); return }
    const action = editing.action.kind === 'mini_program'
      ? { ...editing.action, short_link: editing.action.short_link.trim() }
      : editing.action
    const item = { ...editing, title:editing.title.trim(), action }
    update({...list,items:list.items.some(value => value.id === item.id) ? list.items.map(value => value.id === item.id ? item : value) : [...list.items,item]})
    setEditing(undefined)
  }
  if (config.isError && !list) return <Alert type="error" title={message(config.error)} action={<Button onClick={() => void config.refetch()}>重试</Button>} />
  if (!list) return <p>加载中…</p>
  return <section className="home-entry-management">
    <div className="home-entry-toolbar"><Space><Tag>{list.revision ? `发布版本 ${list.revision}` : '尚未发布'}</Tag>{draft && <Tag color="gold">有未发布编辑</Tag>}</Space>
      <Button type="primary" disabled={!draft || conflict} loading={busy} onClick={() => void publish()}>发布列表</Button>
    </div>
    {error && <Alert type="error" title={error} action={conflict ? <Button onClick={() => void reload()}>重新载入</Button> : undefined} />}
    <div className="home-entry-layout">
      <div className="home-entry-panel">
        <div className="home-entry-toolbar"><strong>入口列表 · {list.items.length} 条</strong><Button disabled={busy || list.items.length >= 100} onClick={() => edit(fresh())}>新增入口</Button></div>
        {!list.items.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无配置" /> : <ol className="home-entry-list">{list.items.map((item,index) =>
          <li key={item.id} draggable={!busy} onDragStart={() => { dragging.current = index }} onDragOver={event => event.preventDefault()} onDragEnd={() => { dragging.current = undefined }} onDrop={event => { event.preventDefault(); if (dragging.current !== undefined) reorder(dragging.current,index); dragging.current = undefined }}>
            <Space size={7}>{iconImage(findIcon(item.icon_key), item.icon_tone)}<strong>{item.title}</strong>{item.promoted && <Tag color="gold">推广</Tag>}</Space>
            <div><Tag>{actions[item.action.kind]}</Tag><Tag>{legacyHome(item) ? '首页目标已停用' : entryStatus(item,isoTime(previewAt) ?? new Date().toISOString())}</Tag></div>
            <small>{item.starts_at ? inputTime(item.starts_at).replace('T',' ') : '不限开始'} — {item.ends_at ? inputTime(item.ends_at).replace('T',' ') : '不限截止'}</small>
            <Space size={2}><Button size="small" disabled={busy || index === 0} aria-label={`上移 ${item.title}`} onClick={() => reorder(index,index-1)}>↑</Button><Button size="small" disabled={busy || index === list.items.length-1} aria-label={`下移 ${item.title}`} onClick={() => reorder(index,index+1)}>↓</Button><Button size="small" disabled={busy} onClick={() => edit(item)}>编辑</Button><Button size="small" danger disabled={busy} onClick={() => update({...list,items:list.items.filter(value => value.id !== item.id)})}>移除</Button></Space>
          </li>)}</ol>}
      </div>
      <aside className="home-entry-panel">
        <div className="home-entry-toolbar"><strong>首页预览</strong><Button size="small" onClick={() => void showPreview()}>预览</Button></div>
        <div className="home-entry-toolbar"><label>自动轮播 <Switch aria-label="自动轮播" checked={list.carousel.autoplay} disabled={busy} onChange={autoplay => update({...list,carousel:{...list.carousel,autoplay}})} /></label>
          <label>间隔（秒） <InputNumber aria-label="轮播间隔" size="small" min={3} max={15} precision={0} value={list.carousel.interval_seconds} disabled={busy || !list.carousel.autoplay} onChange={value => { if (value && value >= 3 && value <= 15) update({...list,carousel:{...list.carousel,interval_seconds:value}}) }} /></label></div>
        <label>预览时间（北京时间）<Input aria-label="预览时间" type="datetime-local" value={previewAt} onChange={event => { previewTurn.current++; setPreview(undefined); setAt(event.target.value) }} /></label>
        <EntryPreview key={preview?.items.map(item => item.id).join(',') ?? ''} preview={preview} icons={icons} />
      </aside>
    </div>
    <Drawer open={!!editing} title="编辑快捷入口" onClose={() => { if (!uploading) setEditing(undefined) }} destroyOnHidden extra={<Button type="primary" disabled={uploading} onClick={saveEntry}>保存到列表</Button>}>
      {editing && <EntryEditor school={school} item={editing} icons={icons} onChange={setEditing} onBusy={setUploading} />}
      {editorError && <Alert type="error" title={editorError} />}
    </Drawer>
  </section>
}

function entryStatus(item: HomeEntryInput, at: string) {
  const time = Date.parse(at)
  return !item.active ? '已停用' : item.starts_at && Date.parse(item.starts_at) > time ? '待开始' : item.ends_at && Date.parse(item.ends_at) <= time ? '已结束' : '在排期内'
}

function EntryEditor({ school, item, icons, onChange, onBusy }: { school:string; item:HomeEntryInput; icons:HomeEntryIcon[]; onChange:(item:HomeEntryInput)=>void; onBusy:(busy:boolean)=>void }) {
  const [search,setSearch] = useState(''), [group,setGroup] = useState(''), [postSearch,setPostSearch] = useState('')
  const { action } = item
  const posts = useQuery({ queryKey:['linjian','home-entry-posts',school,postSearch], queryFn:({ signal }) => operationsApi.postOptions(school,'operation.home_entry.read',postSearch,signal), enabled:action.kind === 'internal_page' && action.page === 'post' })
  const patch = (value: Partial<HomeEntryInput>) => onChange({...item,...value})
  return <div className="home-entry-editor">
    <label>入口名称<Input maxLength={8} value={item.title} onChange={event => patch({title:event.target.value})} /></label>
    <Space wrap><label>推广 <Switch aria-label="推广" checked={item.promoted} onChange={promoted => patch({promoted})} /></label><label>启用 <Switch aria-label="启用" checked={item.active} disabled={legacyHome(item)} onChange={active => patch({active})} /></label></Space>
    <strong>预置图标</strong><Space><Input aria-label="搜索图标" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索图标" /><Select aria-label="图标分类" value={group} style={{minWidth:120}} onChange={setGroup} options={[{value:'',label:'全部分类'},...[...new Set(icons.map(icon => icon.group))].map(value => ({value,label:value}))]} /></Space>
    <div className="home-entry-icons">{icons.filter(icon => (!group || icon.group === group) && `${icon.key} ${icon.label}`.includes(search.trim())).map(icon => <button type="button" key={icon.key} aria-pressed={item.icon_key === icon.key} onClick={() => patch({icon_key:icon.key})}>{iconImage(icon)}{icon.label}</button>)}</div>
    <IconTonePicker value={item.icon_tone} onChange={icon_tone => patch({ icon_tone })} />
    <div className="home-entry-tile" aria-label="当前入口预览">
      {iconImage(icons.find(icon => icon.key === item.icon_key), item.icon_tone)}
      <span title={item.title}>{item.title || '入口名称'}</span>
      {item.promoted && <small>推广</small>}
    </div>
    <label>点击动作<Select aria-label="点击动作" value={action.kind} options={Object.entries(actions).map(([value,label]) => ({ value:value as HomeEntryAction['kind'],label }))} onChange={kind => patch({action:initialAction(kind)})} /></label>
    {action.kind === 'image' && <><MediaPicker school={school} context="operation.home_entry.publish" label="展示图片" value={action.asset_id} onChange={asset_id => patch({action:{...action,asset_id}})} onBusyChange={onBusy} /><label>图片说明<Input.TextArea maxLength={255} value={action.description} onChange={event => patch({action:{...action,description:event.target.value}})} /></label></>}
    {action.kind === 'internal_page' && <><label>站内页面<Select aria-label="站内页面" value={action.page === 'post' ? 'post' : undefined} placeholder="首页目标已停用" options={[{value:'post',label:'帖子详情'}]} onChange={() => patch({action:initialAction('internal_page')})} /></label>
      {action.page === 'post' && <label>目标帖子<Select aria-label="目标帖子" showSearch filterOption={false} onSearch={setPostSearch} value={action.object_id ?? undefined} loading={posts.isFetching} options={(posts.data?.items ?? []).map(post => ({value:post.id,label:post.display_label}))} onChange={object_id => patch({action:{...action,object_id}})} /></label>}</>}
    {action.kind === 'mini_program' && <label>微信小程序短链<Input aria-label="微信小程序短链" value={action.short_link} aria-required={item.active} onChange={event => patch({action:{...action,short_link:event.target.value}})} /><small>在目标小程序右上角「…」选择「复制链接」后粘贴。</small></label>}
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
  if (!pages) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={preview ? '此时点无有效入口' : '点击预览查看当前编辑效果'} />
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
