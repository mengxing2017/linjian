import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, InputNumber, Select, Space, Switch, Table } from 'antd'
import { serviceApi, type ServiceEntity, type EntityInputs, type TargetVersion, type TargetInput, type TargetAction, type ShortcutInput, type EffectiveService, type Presentation } from './api'
import { MediaPicker } from './media-picker'
import { useSchoolPermission } from '../workspace/permissions-context'
import { LocalDateTimePicker } from '../../../shared/date-picker'
import { useSchools } from '../../school-context'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { useEffect } from 'react'
import { notifySuccess } from '../../../shared/notify'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
type RecordValue = Record<string, unknown> & { id?: string; revision?: number }
const names: Record<ServiceEntity, string> = { 'home-shortcuts': '服务入口', 'marketing-slots': '官方营销位' }
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败'
export function OperationServices({ school, mode = 'shortcuts' }: { school?: string; mode?: 'shortcuts' | 'marketing' }) {
  const entity: ServiceEntity = mode === 'marketing' ? 'marketing-slots' : 'home-shortcuts'
  const [page, setPage] = useState(1), [search, setSearch] = useState(''), [editing, setEditing] = useState<RecordValue>(), [open, setOpen] = useState(false), [error, setError] = useState('')
  const can = useSchoolPermission(), group = 'shortcut'
  const platformEntity = !['home-shortcuts'].includes(entity)
  const writable = platformEntity || can(`operation.${group}.${editing?.id ? 'update' : 'create'}`)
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
  useEffect(() => { setNeedsRefresh(false); setError('') }, [school, entity])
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
  return <section><h2>{mode === 'marketing' ? '官方营销位' : '首页与更多服务'}</h2>
    <Space wrap><Input.Search aria-label="搜索服务配置" placeholder="搜索" value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} />
      {(platformEntity || can(`operation.${group}.create`)) && <Button type="primary" onClick={() => { setEditing(undefined); setOpen(true) }}>新增{names[entity]}</Button>}
      <Button onClick={() => void reload()}>刷新</Button>
    </Space>
    {(error || query.error) && <Alert type="error" title={error || query.error?.message} />}
    <Table<RecordValue> rowKey={row => String(row.id)} dataSource={rows.slice(0, 20)} loading={query.isFetching} pagination={false} expandable={(!school && entity==='home-shortcuts')?{expandedRowRender:row=><TargetHistory versions={(row.versions as TargetVersion[] | undefined) ?? []}/>} : undefined} columns={[
      { title: '名称', render: (_, row) => String(row.title ?? row.name ?? '') },
      { title: '状态', render: (_, row) => row.target_version_id ? (row.versions as TargetVersion[] | undefined)?.find(version => version.id === row.target_version_id)?.state : row.active ? '已启用' : '已停用' },
      { title: '操作', fixed: 'right', render: (_, row) => <Space wrap>
        <Button onClick={() => { setEditing(row); setOpen(true) }}>{platformEntity || can(`operation.${group}.update`) ? '编辑' : '查看'}</Button>
        {!school && entity === 'home-shortcuts' && ((row.versions as TargetVersion[] | undefined) ?? []).filter(version => version.id === row.target_version_id).map(version => <Space key={version.id}>
          {version.state === 'draft' && <Button onClick={() => void decide(row, version, 'submit')}>提交审核</Button>}
          {version.state === 'pending' && <><Button onClick={() => void decide(row, version, 'approve')}>批准</Button><Button danger onClick={() => void decide(row, version, 'reject')}>驳回</Button></>}
          {['approved', 'pending'].includes(version.state) && <Button danger onClick={() => void decide(row, version, 'withdraw')}>撤回</Button>}
        </Space>)}
        {!platformEntity && can(`operation.${group}.delete`) && <Button danger onClick={() => { if (!globalThis.confirm('确认删除此配置？')) return; void serviceApi.remove(school, entity, String(row.id), Number(row.revision)).then(() => query.refetch()).catch(cause => setError(message(cause))) }}>删除</Button>}
      </Space> },
    ]} />
    <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button><span>第 {page} 页</span><Button disabled={rows.length <= 20} onClick={() => setPage(page + 1)}>下一页</Button></Space>
    {school && mode === 'shortcuts' && can('operation.shortcut.preview') && <SchoolServices school={school} />}
    {open && <Drawer open size="large" title={names[entity]} onClose={() => setOpen(false)}><ServiceEditor key={`${school}:${entity}:${editing?.id ?? 'new'}`} school={school} entity={entity} item={editing} readOnly={!writable} saved={async () => { const active = capture(); setOpen(false); const result = await query.refetch(); if (active() && result.error) setError('操作已完成，列表刷新失败，请刷新查看') }} /></Drawer>}
    {mode === 'marketing' && <Alert type="info" title="官方单元只使用官方组件，不配置第三方链接。学校需单独启用；资格材料不能代替真实接入验收。" />}
  </section>
}
function initial(entity: ServiceEntity, item?: RecordValue): RecordValue {
  if (item) {
    const keys: Record<ServiceEntity, string[]> = {
      'home-shortcuts': ['revision','title','subtitle','badge','image_ref','note','action','active','featured','sort_order','starts_at','ends_at'],
      'marketing-slots': ['revision','name','ad_unit_id','format','reward_scene','qualification','active'],
    }
    return Object.fromEntries(keys[entity].map(key => [key, item[key]]))
  }
  switch (entity) {
    case 'home-shortcuts': return { revision: 0, title: '', subtitle: '', badge: '', image_ref: { kind: 'asset', id: '' }, note: null, action: { kind: 'none' }, active: true, featured: true, sort_order: 0, starts_at: null, ends_at: null }
    case 'marketing-slots': return { revision: 0, name: '', ad_unit_id: '', format: 'custom', reward_scene: null, qualification: '', active: false }
  }
}
function ServiceEditor({ school, entity, item, readOnly, saved }: { school?: string; entity: ServiceEntity; item?: RecordValue; readOnly: boolean; saved: () => Promise<void> }) {
  const [written, setWritten] = useState(false)
  const can=useSchoolPermission()
  const [form, setForm] = useState<RecordValue>(() => initial(entity, item)), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [previewSchool,setPreviewSchool]=useState(school??''),[previewAt,setPreviewAt]=useState(''),[previewRows,setPreviewRows]=useState<EffectiveService[]>(),[uploading,setUploading]=useState(false)
  const schools=useSchools(), setDirty=useUnsavedChanges()
  const pending = useRef(false)
  const capture = useOperationScope(`${school}:${entity}:${item?.id ?? 'new'}`)
  useEffect(()=>{setDirty(false);return()=>setDirty(false)},[setDirty])
  const patch = (value: Record<string, unknown>) => { setDirty(true); setPreviewRows(undefined); setForm(previous => ({ ...previous, ...value })) }
  const text = (key: string, label: string, multiline = false) => <label key={key}>{label}{multiline ? <Input.TextArea aria-label={label} value={String(form[key] ?? '')} maxLength={2000} onChange={event => patch({ [key]: event.target.value })} /> : <Input aria-label={label} value={String(form[key] ?? '')} maxLength={2000} onChange={event => patch({ [key]: event.target.value })} />}</label>
  async function save() {
    if (pending.current || written || readOnly || busy || uploading) return
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try {
      await serviceApi.save(school, entity, form as unknown as EntityInputs[ServiceEntity], item?.id)
      if (!active()) return
      setWritten(true)
      setDirty(false)
      notifySuccess(`${names[entity]}${item?.id ? '已保存' : '已创建'}`)
      await refreshAfterWrite(saved, () => { if (active()) setError('配置已保存，列表刷新失败，请关闭编辑并刷新查看') })
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { if (active()) { pending.current = false; setBusy(false) } }
  }
  async function preview() {if(!previewSchool)return;setBusy(true);setError('');try{const config=await serviceApi.preview(previewSchool);const result=await serviceApi.draftPreview(previewSchool,{token:config.token,at:previewAt?new Date(previewAt).toISOString():new Date().toISOString(),resource_id:item?.id??null,platform_default:!school,draft:form as unknown as ShortcutInput});setPreviewRows(result.items)}catch(cause){setError(message(cause))}finally{setBusy(false)}}
  return <Space orientation="vertical" className="full-width"><fieldset disabled={readOnly || busy || uploading} style={{ border: 0 }}><div className="form-grid">
    {entity === 'home-shortcuts' ? <>
      {text('title','入口名称')}{text('note','后台备注',true)}{text('subtitle','副标题')}{text('badge','角标')}
      <MediaPicker school={school} context={item ? 'operation.shortcut.update' : 'operation.shortcut.create'} label="服务图标" onBusyChange={setUploading} value={(form.image_ref as ShortcutInput['image_ref']).id || null} onChange={id => patch({ image_ref: { kind:'asset', id: id ?? '' } })} />
      <ShortcutActionEditor action={form.action as ShortcutInput['action']} schools={schools.data ?? []} platform={!school} onBusyChange={setUploading} change={action => patch({ action })} />
      <label>首页精选<Switch checked={Boolean(form.featured)} onChange={value => patch({featured:value})} /></label>
    </> : text('name','名称')}
    {entity === 'marketing-slots' && <>{text('ad_unit_id','官方广告单元 ID')}<label>官方形态<Select value={String(form.format)} options={[{value:'custom',label:'原生模板'},{value:'rewarded',label:'自愿激励视频：本次服务区配色'}]} onChange={format=>patch({format,reward_scene:format==='rewarded'?'service_theme':null})}/></label>{text('qualification','官方资格与核验说明',true)}</>}
    {'active' in form && <label>启用<Switch checked={Boolean(form.active)} onChange={value=>patch({active:value})} /></label>}
    {'sort_order' in form && <label>排序<InputNumber value={Number(form.sort_order)} precision={0} onChange={value=>patch({sort_order:value ?? 0})} /></label>}
    {['starts_at','ends_at'].filter(key=>key in form).map(key=><label key={key}>{key==='starts_at'?'开始时间':'结束时间'}<LocalDateTimePicker value={form[key] ? localTime(String(form[key])) : ''} onChange={value=>patch({[key]:value?new Date(value).toISOString():null})} /></label>)}
  </div></fieldset>{error && <Alert type={written ? 'warning' : 'error'} title={error} />}
    {!readOnly && can('operation.shortcut.preview') && entity==='home-shortcuts'&&<Space wrap><label>预览学校<Select style={{minWidth:180}} value={previewSchool||undefined} disabled={!!school} options={schools.data?.map(value=>({value:value.id,label:value.name}))} onChange={setPreviewSchool}/></label><LocalDateTimePicker value={previewAt} onChange={setPreviewAt}/><Button disabled={!previewSchool||busy||uploading} onClick={()=>void preview()}>预览未保存配置</Button></Space>}
    {previewRows&&<Table<EffectiveService> rowKey="id" dataSource={previewRows} pagination={false} columns={[{title:'预览顺序',dataIndex:'title'},{title:'状态',render:(_,row)=>row.hidden_reason??'有效'}]}/>}
    {!readOnly && <Button type="primary" loading={busy} disabled={written || uploading} onClick={()=>void save()}>保存</Button>}
    {written && error && <Button onClick={() => void refreshAfterWrite(saved, () => setError('配置已保存，列表刷新失败，请关闭编辑并刷新查看'))}>重试刷新</Button>}</Space>
}
function TargetHistory({versions}:{versions:TargetVersion[]}) {
  return <Space orientation="vertical" className="full-width">{versions.map((version,index)=><details key={version.id}><summary>版本 {version.version_number} · {version.state} · {version.content_digest}</summary>
    {(['provider','purpose','disclosure','school_ids','promoted','action'] as const).map(key=><p key={key}><strong>{key}{index+1<versions.length&&JSON.stringify(version.config[key])!==JSON.stringify(versions[index+1].config[key])?'（已变化）':''}</strong>：{typeof version.config[key]==='string'?String(version.config[key]):JSON.stringify(version.config[key])}</p>)}
    <Table rowKey="id" pagination={false} dataSource={version.reviews} columns={[{title:'时间',dataIndex:'created_at'},{title:'审核人',dataIndex:'actor_id'},{title:'动作',dataIndex:'decision'},{title:'理由',dataIndex:'reason'}]}/>
  </details>)}</Space>
}
function localTime(value:string) { const date=new Date(value); return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16) }
function ShortcutActionEditor({ action, schools, platform, change, onBusyChange }: { action: ShortcutInput['action']; schools: {id:string;name:string}[]; platform: boolean; change: (action: ShortcutInput['action']) => void; onBusyChange: (busy: boolean) => void }) {
  const config = action.kind === 'external' ? action.config : undefined
  const destination = config?.action
  const update = (patch: Partial<TargetInput>) => { if (config) change({kind:'external', config:{...config,...patch}}) }
  const actionKinds = [{value:'mini_program', label:'第三方小程序'}, {value:'web_view', label:'受控 H5'}, {value:'copy_link', label:'复制链接'}, {value:'qr_code', label:'服务二维码'}]
  function setKind(kind: TargetAction['kind']) {
    update({action: kind === 'mini_program' ? {kind,app_id:'',path:''} : kind === 'qr_code' ? {kind,asset_id:''} : {kind,url:''}})
  }
  return <>
    <label>访问方式<Select value={action.kind} options={[{value:'none',label:'仅说明'},{value:'internal_page',label:'站内页面'},...(platform ? [{value:'external',label:'外部服务'}] : [])]} onChange={kind => change(kind === 'none' ? {kind} : kind === 'internal_page' ? {kind,page:'feed',object_id:null} : {kind:'external',config:{school_ids:null,promoted:false,provider:'',purpose:'',disclosure:'',contact:'',complaint:'',action:{kind:'copy_link',url:''}}})} /></label>
    {action.kind === 'internal_page' && <>
      <label>目标页面<Select value={action.page} options={[{value:'feed',label:'首页'},{value:'post',label:'帖子'}]} onChange={page => change({...action,page,object_id:null})}/></label>
      {action.page === 'post' && <label>本校已审核帖子 ID<Input value={action.object_id ?? ''} onChange={event => change({...action,object_id:event.target.value})}/></label>}
    </>}
    {config && destination && <>
      <label>外部动作<Select value={destination.kind} options={actionKinds} onChange={setKind} /></label>
      {destination.kind === 'mini_program' && <><label>目标 AppID<Input value={destination.app_id} onChange={event => update({action:{...destination,app_id:event.target.value}})}/></label><label>目标路径<Input value={destination.path} onChange={event => update({action:{...destination,path:event.target.value}})}/></label></>}
      {(destination.kind === 'web_view' || destination.kind === 'copy_link') && <label>业务 HTTPS 链接<Input value={destination.url} onChange={event => update({action:{...destination,url:event.target.value}})}/></label>}
      {destination.kind === 'qr_code' && <MediaPicker qrCode context="operation.shortcut.create" label="服务二维码" onBusyChange={onBusyChange} value={destination.asset_id || null} onChange={id => update({action:{kind:'qr_code',asset_id:id ?? ''}})}/>}
      <label>适用范围<Select value={config.school_ids === null ? 'all' : 'selected'} options={[{value:'all',label:'所有学校'},{value:'selected',label:'指定学校'}]} onChange={mode => update({school_ids:mode === 'all' ? null : []})} /></label>
      {config.school_ids !== null && <label>指定学校<Select mode="multiple" value={config.school_ids} options={schools.map(school => ({value:school.id,label:school.name}))} onChange={school_ids => update({school_ids})} /></label>}
      {([{key:'provider',label:'服务提供方'},{key:'purpose',label:'用途'},{key:'disclosure',label:'公开披露'},{key:'contact',label:'联系方式'},{key:'complaint',label:'投诉方式'}] as const).map(({key,label}) => <label key={key}>{label}<Input value={config[key]} onChange={event => update({[key]:event.target.value})}/></label>)}
      <label>合作推广<Switch checked={config.promoted} onChange={promoted => update({promoted})}/></label>
    </>}
  </>
}
function SchoolServices({school}:{school:string}) {
  const can=useSchoolPermission(), [at,setAt]=useState(''), [error,setError]=useState(''), [editing,setEditing]=useState<EffectiveService>(), [presentation,setPresentation]=useState<Presentation>({}), [dragged,setDragged]=useState(''), [selected,setSelected]=useState<string[]>([])
  const [saving, setSaving] = useState(false), [uploading, setUploading] = useState(false)
  const pending = useRef(false)
  const capture = useOperationScope(`${school}:${editing?.id ?? ''}`)
  const captureSchool = useOperationScope(school)
  const query=useQuery({queryKey:['linjian','effective-service-preview',school,at],queryFn:async()=>{
    let page=1;const result=await serviceApi.preview(school,{page,size:100,at:at?new Date(at).toISOString():undefined});const items=[...result.items];let more=result.has_more
    while(more){const next=await serviceApi.preview(school,{page:++page,size:100,at:at?new Date(at).toISOString():undefined});if(next.token!==result.token)throw new Error('配置已变化，请刷新');items.push(...next.items);more=next.has_more;if(items.length>1000)throw new Error('排序集合超过一千项，请缩减配置')}
    return {...result,items}
  }})
  const actionPending = useRef(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  useEffect(() => { setNeedsRefresh(false); setError('') }, [school])
  async function reload() {
    const active = captureSchool()
    const refreshed = await refreshAfterWrite(() => query.refetch(), () => { if (active()) setError('服务配置已变更，列表刷新失败，请刷新查看') })
    if (active() && refreshed) { setNeedsRefresh(false); setError('') }
  }
  async function run(action: () => Promise<unknown>, success: string) {
    if (actionPending.current || pending.current || needsRefresh) return
    const active = captureSchool()
    actionPending.current = true; setError('')
    try {
      await action()
      if (!active()) return
      notifySuccess(success)
      setSelected([])
      await refreshAfterWrite(() => query.refetch(), () => { if (active()) { setNeedsRefresh(true); setError(`${success}，列表刷新失败，请刷新查看`) } })
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { actionPending.current = false }
  }
  const rows=query.data?.items??[]
  async function saveOverride() {
    if (!editing || !query.data || pending.current || uploading) return
    const active = capture(), activeSchool = captureSchool()
    pending.current = true; setSaving(true); setError('')
    try {
      await serviceApi.override(school, editing.id, editing.override_revision, query.data.token, presentation)
      if (!active()) return
      notifySuccess('本校展示设置已保存')
      setEditing(undefined)
      const result = await query.refetch()
      if (activeSchool() && result.error) setError('本校展示设置已保存，列表刷新失败，请刷新查看')
    } catch (cause) { if (active()) setError(message(cause)) }
    finally { pending.current = false; if (activeSchool()) setSaving(false) }
  }
  function batch(active:boolean){const items=rows.filter(row=>selected.includes(row.id)).map(row=>({id:row.id,revision:row.school_id?row.revision:row.override_revision,active}));if(!items.length||!query.data)return;void run(()=>serviceApi.batch(school,'batch-status',query.data!.token,items), '服务展示状态已更新')}
  function reorder(target:string){if(!dragged||dragged===target||!query.data)return;const ordered=[...rows],from=ordered.findIndex(row=>row.id===dragged),to=ordered.findIndex(row=>row.id===target);if(from<0||to<0)return;const [item]=ordered.splice(from,1);ordered.splice(to,0,item);void run(()=>serviceApi.batch(school,'order',query.data!.token,ordered.map(row=>({id:row.id,revision:row.school_id?row.revision:row.override_revision}))), '服务排序已保存');setDragged('')}
  return <section><h3>学校服务排序与预览</h3><LocalDateTimePicker value={at} onChange={setAt} /><p>拖动列表项调整显示顺序。本校设置只影响展示，不会修改服务跳转目标或必须展示的说明。预览不会计入曝光。</p>
    {(error||query.error)&&<Alert type="error" title={error||query.error?.message} />}
    {error.includes('刷新失败') && <Button onClick={() => void reload()}>重试刷新</Button>}
    {can('operation.shortcut.update')&&<Space><Button disabled={!selected.length} onClick={()=>batch(true)}>批量启用</Button><Button disabled={!selected.length} onClick={()=>batch(false)}>批量隐藏</Button></Space>}
    <Table<EffectiveService> rowKey="id" dataSource={rows} pagination={false} rowSelection={can('operation.shortcut.update')?{selectedRowKeys:selected,onChange:keys=>setSelected(keys.map(String))}:undefined} onRow={row=>({draggable:can('operation.shortcut.update'),onDragStart:()=>setDragged(row.id),onDragOver:event=>event.preventDefault(),onDrop:()=>reorder(row.id)})} columns={[
      {title:'入口',dataIndex:'title'},{title:'来源',render:(_,row)=>row.school_id?'本校':'平台默认'},{title:'预览状态',render:(_,row)=>row.hidden_reason??'有效'},
      {title:'操作',fixed:'right',render:(_,row)=>can('operation.shortcut.update')&&<Space>
        <Button onClick={()=>void run(()=>serviceApi.batch(school,'batch-status',query.data!.token,[{id:row.id,revision:row.school_id?row.revision:row.override_revision,active:row.hidden_reason==='入口已停用'}]), '服务展示状态已更新')}>启用/隐藏</Button>
        {!row.school_id&&<Button onClick={()=>{setEditing(row);setPresentation({})}}>自定义本校展示</Button>}
        {!row.school_id&&row.override_revision>0&&<Button onClick={()=>void run(()=>serviceApi.reset(school,row.id,row.override_revision), '服务展示已恢复默认')}>恢复默认</Button>}
      </Space>},
    ]}/>
    {editing&&<Drawer open title="本校展示设置" onClose={()=>setEditing(undefined)}><p>未修改的字段使用平台默认内容。清空副标题或角标后，该内容将不显示；点击“使用平台默认”可恢复。标题不能为空。</p><fieldset disabled={saving} style={{ border: 0 }}><Space orientation="vertical" className="full-width">
      {(['title','subtitle','badge'] as const).map(key=><label key={key}>{({title:'标题',subtitle:'副标题',badge:'角标'} as const)[key]}<Input value={presentation[key]??''} placeholder={`当前展示：${editing[key]}`} onChange={event=>setPresentation({...presentation,[key]:event.target.value})}/><Button size="small" onClick={()=>setPresentation(previous=>{const next={...previous};delete next[key];return next})}>使用平台默认</Button></label>)}
      <MediaPicker school={school} context="operation.shortcut.update" label="本校图标" value={presentation.image_ref?.id??null} onBusyChange={setUploading} onChange={id=>setPresentation(previous=>{const next={...previous};if(id)next.image_ref={kind:'asset',id};else delete next.image_ref;return next})}/>
      <label>首页精选<Select allowClear placeholder="使用平台默认" value={presentation.featured===undefined?undefined:String(presentation.featured)} options={[{value:'true',label:'精选'},{value:'false',label:'非精选'}]} onChange={value=>setPresentation(previous=>{const next={...previous};if(value===undefined)delete next.featured;else next.featured=value==='true';return next})}/></label>
      <Button type="primary" loading={saving} disabled={saving || uploading} onClick={()=>void saveOverride()}>保存设置</Button>
    </Space></fieldset></Drawer>}
  </section>
}
