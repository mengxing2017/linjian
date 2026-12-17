import { RequiredLabel } from '../../../shared/required-label'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Dropdown, Input, Modal, Select, Space, Spin, Tag } from 'antd'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { browserClient, createSchoolPermissionsClient, type ManagementMember, type MemberPermissions, type School } from './api'
import { applySettings, conflictDraft, draftChanges, effectLabels, initialDraft, overridesOf, permissionView, recommendationKey, resultLabels, roleLabel, serializeOverrides, type Draft, type Mode, type Role, type Setting } from './member-permission-draft'
import './member-permission-editor.css'

const permissionsApi = createSchoolPermissionsClient(browserClient)
const options = Object.entries(effectLabels) as [Setting, string][]
const shortcuts = [
  ['帖子查看', [1]], ['帖子审核', [1, 2]], ['帖子编辑', [1, 3]], ['帖子删除', [1, 6]],
  ['评论管理', [8, 9, 10, 11]], ['举报处理', [12, 13]], ['群二维码设置', [14, 15, 16, 17]],
  ['首页广告位设置', [18, 19, 20, 21]], ['用户查看与处置', [40, 41]],
] as const
const actions = { remove_management: ['取消后台职责', '降为仅基础关系，并清空单独设置。'], revoke: ['撤销学校关系', '撤销该成员的学校关系，并清空单独设置。'] } as const
type Action = keyof typeof actions
interface Props { school: School; account: ManagementMember; currentUserId?: string; platformAdmin: boolean; onBack: () => void; onSaved: () => void }
type Catalog = Awaited<ReturnType<typeof permissionsApi.catalog>>
type ActorPermissions = Awaited<ReturnType<typeof permissionsApi.mine>>

export function MemberPermissionEditor(props: Props) {
  const { school, account, currentUserId, platformAdmin, onBack } = props
  const title = useRef<HTMLHeadingElement>(null)
  const scope = ['linjian', 'school-members', currentUserId, school.id]
  const catalog = useQuery({ queryKey: [...scope, 'catalog'], queryFn: ({ signal }) => permissionsApi.catalog(school.id, signal) })
  const detail = useQuery({ queryKey: [...scope, 'detail', account.id], queryFn: ({ signal }) => permissionsApi.detail(school.id, account.id, signal) })
  const mine = useQuery({ queryKey: ['linjian', 'school-permissions', currentUserId, school.id], queryFn: ({ signal }) => permissionsApi.mine(school.id, signal), enabled: !platformAdmin && Boolean(currentUserId) })
  useEffect(() => { title.current?.focus() }, [])

  async function reload() {
    const [latest, directory] = await Promise.all([detail.refetch({ throwOnError: true }), catalog.refetch({ throwOnError: true })])
    if (!latest.data || !directory.data || latest.data.catalog_version !== directory.data.catalog_version) throw new Error('权限目录仍在更新，请重新读取后核对。')
    return { latest: latest.data, directory: directory.data }
  }

  function retry() { void Promise.all([catalog.refetch(), detail.refetch()]) }

  return <section className="member-permission-page" aria-labelledby="member-permission-title">
    <div className="member-permission-scope">
      <header className="member-permission-heading">
        <div className="member-permission-crumb">学校成员与权限 / 权限配置</div>
        <h2 id="member-permission-title" ref={title} tabIndex={-1}>权限配置</h2>
        <p>先看角色默认，再决定是否为这名成员单独设置。草稿不会立即生效。</p>
      </header>
      {catalog.data && detail.data ? <PermissionForm {...props} initial={detail.data} observed={detail.data} catalog={catalog.data} readError={detail.error?.message || catalog.error?.message} loading={detail.isFetching || catalog.isFetching}
        mine={mine.isSuccess && !mine.isFetching ? mine.data : undefined} mineError={mine.isError} retryMine={() => void mine.refetch()} reload={reload} /> : <>
        <Button onClick={onBack}>返回成员列表</Button>
        {catalog.error || detail.error ? <Alert type="error" title="无法读取权限配置" description={catalog.error?.message || detail.error?.message} action={<Button onClick={retry}>重试读取</Button>} /> : <Spin indicator={undefined} size="small" aria-label="正在加载权限配置" />}
      </>}
    </div>
  </section>
}

function getMode(target: MemberPermissions, catalog: Catalog, platformAdmin: boolean, currentUserId: string | undefined, mine?: ActorPermissions): Mode {
  if (!target.active || target.mode === 'platform') return 'read'
  if (platformAdmin && catalog.editable) return 'full'
  if (!platformAdmin && currentUserId && target.id !== currentUserId && target.role === 'operator' && mine?.role === 'admin' && mine.effective_permissions.includes('school.member.recommendation.assign') && mine.effective_permissions.includes(recommendationKey)) return 'recommendation'
  return 'read'
}

function PermissionForm({ school, currentUserId, platformAdmin, onBack, onSaved, initial, observed, catalog, readError, loading, mine, mineError, retryMine, reload }: Props & {
  initial: MemberPermissions; observed: MemberPermissions; catalog: Catalog; readError?: string; loading: boolean; mine?: ActorPermissions; mineError: boolean; retryMine: () => void;
  reload: () => Promise<{ latest: MemberPermissions; directory: Catalog }>;
}) {
  const [base, setBase] = useState(initial)
  const [draft, setDraft] = useState(() => initialDraft(initial))
  const [group, setGroup] = useState<string>()
  const [query, setQuery] = useState('')
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [onlyRisk, setOnlyRisk] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [reason, setReason] = useState('')
  const [actionReason, setActionReason] = useState('')
  const [preview, setPreview] = useState<'save' | Action>()
  const [conflict, setConflict] = useState(false)
  const [comparison, setComparison] = useState<{ latest: MemberPermissions; directory: Catalog }>()
  const [keepRole, setKeepRole] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [dialogs, contextHolder] = Modal.useModal()
  const rowRefs = useRef(new Map<string, HTMLElement>())
  const focusKey = useRef<string>(undefined)
  const formId = useId()
  const markDirty = useUnsavedChanges()
  const capture = useOperationScope(`${currentUserId}:${school.id}:${initial.id}`)

  const mode = getMode(base, catalog, platformAdmin, currentUserId, mine)
  const observedMode = getMode(observed, catalog, platformAdmin, currentUserId, mine)
  const writable = mode !== 'read' && observedMode === mode
  const definitions = catalog.permissions
  const byKey = new Map(definitions.map(item => [item.key, item]))
  const label = (key: string) => byKey.get(key)?.name ?? key
  const view = permissionView(definitions, mode === 'read' ? observed : base, draft, mode)
  const conflictMode = platformAdmin && base.active && base.mode !== 'platform' ? 'full' : !platformAdmin ? 'recommendation' : 'read'
  const rawChanges = draftChanges(base, draft, conflictMode)
  const roleChanged = conflictMode === 'full' && base.role !== draft.role
  const dirty = roleChanged || rawChanges.length > 0
  const stale = conflict || base.catalog_version !== catalog.catalog_version || observed.revision !== base.revision || observed.catalog_version !== base.catalog_version
  const locked = busy || stale || loading || Boolean(readError) || !writable
  const missing = view.rows.filter(row => row.missing.length)
  const canPreview = !locked && dirty && !missing.length && !view.invalid.length
  const groups = [...new Set(definitions.map(item => item.group))]
  const activeGroup = group ?? (mode === 'recommendation' ? byKey.get(recommendationKey)?.group : undefined) ?? groups[0]
  const keyword = query.trim().toLowerCase()
  const changedKeys = new Set(view.changes.map(row => row.definition.key))
  const visible = view.rows.filter(({ definition }) => (keyword ? [definition.name, definition.description, definition.key].some(value => value.toLowerCase().includes(keyword)) : activeGroup === '' || activeGroup === definition.group) && (!onlyChanged || changedKeys.has(definition.key)) && (!onlyRisk || definition.high_risk))
  const added = [...view.effective].filter(key => !base.effective_permissions.includes(key))
  const removed = base.effective_permissions.filter(key => !view.effective.has(key))

  useEffect(() => {
    markDirty(dirty || busy)
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
    if (dirty || busy) window.addEventListener('beforeunload', warn)
    return () => { markDirty(false); window.removeEventListener('beforeunload', warn) }
  }, [dirty, busy, markDirty])

  useEffect(() => {
    if (!focusKey.current) return
    rowRefs.current.get(focusKey.current)?.focus()
    focusKey.current = undefined
  }, [activeGroup, onlyChanged, onlyRisk, keyword])

  function locate(key: string) {
    const item = byKey.get(key)
    if (!item) return
    const node = rowRefs.current.get(key)
    if (node && !keyword && !onlyChanged && !onlyRisk && activeGroup === item.group) { node.focus(); return }
    focusKey.current = key
    setGroup(item.group); setQuery(''); setOnlyChanged(false); setOnlyRisk(false)
  }

  function update(key: string, setting: Setting) { setDraft(previous => ({ ...previous, overrides: applySettings(previous.overrides, [[key, setting]]) })) }

  async function confirmLocal(title: string, description: ReactNode, callback: () => void, okText?: string) {
    const active = capture()
    if (await dialogs.confirm({ title, content: description, okText, cancelText: '继续核对' }) && active()) callback()
  }

  function back() {
    if (busy || pending.current) return
    if (dirty) void confirmLocal('有未保存的修改', '返回成员列表会放弃本次草稿。', onBack, '返回成员列表')
    else onBack()
  }

  function setRole(role: Role) {
    if (locked || mode !== 'full' || role === draft.role) return
    void confirmLocal(`切换配置角色为${roleLabel(role)}？`, '切换会清空本次草稿的单独设置，改为继承新角色默认。保存前不会影响该成员。', () => setDraft({ role, overrides: new Map() }), '切换角色')
  }

  function batch(effect: Setting, shortcut?: readonly number[]) {
    if (locked || mode !== 'full') return
    const items = definitions.filter(item => item.applicable_roles.includes(draft.role) && (!shortcut || shortcut.includes(Number(item.id.slice(1)))))
    const updates = items.filter(item => (draft.overrides.get(item.key) ?? 'inherit') !== effect)
    void confirmLocal('预览批量设置', <div>
      <p>将 {items.length} 个适用权限设为「{effectLabels[effect]}」。当前筛选不会限制操作范围，仅更新草稿。</p>
      {updates.length ? <ul className="member-permission-changes">{updates.map(item => <li key={item.key}>{item.name}：{effectLabels[draft.overrides.get(item.key) ?? 'inherit']} → {effectLabels[effect]} {item.high_risk && <Tag color="orange">高风险</Tag>}</li>)}</ul> : <p>没有需要覆盖的设置。</p>}
    </div>, () => setDraft(previous => ({ ...previous, overrides: applySettings(previous.overrides, items.map(item => [item.key, effect])) })), '应用到草稿')
  }

  async function submit() {
    if (!preview || locked || pending.current) return
    const action = preview === 'save' ? undefined : preview
    const explanation = (action ? actionReason : reason).trim()
    if (!explanation || (action ? mode !== 'full' : !canPreview)) return
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try {
      const command = { catalog_version: catalog.catalog_version, expected_revision: base.revision, reason: explanation }
      if (action) await permissionsApi.action(school.id, base.id, { ...command, action })
      else if (mode === 'full') await permissionsApi.save(school.id, base.id, { ...command, role: draft.role, overrides: serializeOverrides(draft.overrides) })
      else if (mode === 'recommendation') await permissionsApi.recommendation(school.id, base.id, { ...command, effect: draft.overrides.get(recommendationKey) ?? 'inherit' })
      if (active()) onSaved()
    } catch (failure) {
      if (!active()) return
      setError((failure as Error).message)
      if ((failure as { status?: number }).status === 409) { setConflict(true); setPreview(undefined) }
    } finally { pending.current = false; if (active()) setBusy(false) }
  }

  async function loadLatest() {
    if (pending.current || busy) return
    const active = capture()
    pending.current = true; setBusy(true)
    try {
      const latest = await reload()
      if (active()) { setComparison(latest); setSelected(new Set()); setKeepRole(false); setError('') }
    } catch (failure) { if (active()) setError((failure as Error).message) }
    finally { pending.current = false; if (active()) setBusy(false) }
  }

  function adopt(next: MemberPermissions, nextDraft: Draft) {
    setBase(next); setDraft(nextDraft); setComparison(undefined); setConflict(false); setError('')
  }

  const proposed = comparison && conflictDraft(base, draft, comparison.latest, conflictMode, keepRole, selected)
  const canReapply = comparison && getMode(comparison.latest, comparison.directory, platformAdmin, currentUserId, mine) === conflictMode && conflictMode !== 'read'
  const comparedOverrides = comparison && overridesOf(comparison.latest)
  const baseOverrides = overridesOf(base)
  const comparisonKeys = new Set([...rawChanges.map(item => item.key), ...[...(comparedOverrides?.keys() ?? []), ...baseOverrides.keys()].filter(key => comparedOverrides?.get(key) !== baseOverrides.get(key))])
  const action = preview && preview !== 'save' ? preview : undefined

  return <>
    {contextHolder}
    <div className="member-permission-identity">
      <div><strong>{observed.display_name}</strong> <Tag color={observed.active ? 'green' : 'default'}>{observed.active ? '账号正常' : '账号停用'}</Tag><div>{observed.username} · {school.name}</div></div>
      <Space wrap>
        <span>当前后台角色：<strong>{observed.mode === 'platform' ? '平台管理员' : roleLabel(observed.role)}</strong></span>
        {mode === 'full' && <label htmlFor={`${formId}-role`} className="member-permission-role">配置角色 <Select id={`${formId}-role`} disabled={locked} value={draft.role} onChange={setRole} options={[{ value: 'operator', label: '运营' }, { value: 'admin', label: '学校管理员' }]} /></label>}
        <Button disabled={busy} onClick={back}>返回成员列表</Button>
      </Space>
    </div>
    {observed.mode === 'platform' ? <Alert type="info" title="平台身份不受学校单独设置限制" /> : !observed.active ? <Alert type="info" title="停用账号只读，请先在后台账号管理中启用。" /> : mode !== 'full' && <Alert type="info" title={mode === 'recommendation' ? '通用权限只读，仅「推荐/重推帖子」可单独设置。' : '只读：通用权限仅平台可配置。'} />}
    {mineError && <Alert type="warning" title="当前账号的权限读取失败" action={<Button onClick={retryMine}>重试读取当前权限</Button>} />}
    {readError && <Alert type="error" title="权限读取失败，暂不可提交" description={readError} action={<Button loading={busy} onClick={() => void loadLatest()}>重试读取</Button>} />}
    {error && !preview && <Alert type="error" title={error} />}
    {stale && <Alert type="warning" title="配置或目录已更新，草稿已保留，请读取最新配置后核对。" action={<Button loading={busy} onClick={() => void loadLatest()}>读取最新配置</Button>} />}
    {comparison && proposed && <section className="member-permission-panel" aria-label="授权冲突核对">
      <h3>核对授权版本 {base.revision} → {comparison.latest.revision}</h3>
      <p>仅重新应用勾选的本次修改，未选的设置保留最新配置。</p>
      <div className="member-permission-compare" role="table" aria-label="授权差异">
        <div role="row"><strong role="columnheader">项目</strong><strong role="columnheader">先前基线</strong><strong role="columnheader">最新配置</strong><strong role="columnheader">当前草稿</strong><strong role="columnheader">重新应用</strong></div>
        <div role="row"><span role="cell">角色</span><span role="cell">{roleLabel(base.role)}</span><span role="cell">{roleLabel(comparison.latest.role)}</span><span role="cell">{roleChanged ? roleLabel(draft.role) : roleLabel(base.role)}</span><span role="cell">{roleChanged && canReapply && <Checkbox aria-label="重新应用角色" checked={keepRole} onChange={event => { setKeepRole(event.target.checked); setSelected(new Set()) }} />}</span></div>
        {[...comparisonKeys].map(key => {
          const change = rawChanges.find(item => item.key === key)
          const item = comparison.directory.permissions.find(item => item.key === key)
          return <div role="row" key={key}>
            <span role="cell">{item?.name ?? label(key)}</span>
            <span role="cell">{effectLabels[baseOverrides.get(key) ?? 'inherit']}</span>
            <span role="cell">{effectLabels[comparedOverrides?.get(key) ?? 'inherit']}</span>
            <span role="cell">{effectLabels[change?.after ?? baseOverrides.get(key) ?? 'inherit']}</span>
            <span role="cell">{change && canReapply && (item?.applicable_roles.includes(proposed.role) ? <Checkbox aria-label={`重新应用${item.name}`} checked={selected.has(key)} onChange={event => setSelected(previous => { const next = new Set(previous); if (event.target.checked) next.add(key); else next.delete(key); return next })} /> : '已移除或角色不适用')}</span>
          </div>
        })}
      </div>
      <Space wrap><Button onClick={() => adopt(comparison.latest, initialDraft(comparison.latest))}>使用最新配置</Button>{canReapply && <Button type="primary" disabled={!keepRole && !selected.size} onClick={() => adopt(comparison.latest, proposed)}>重新应用所选改动</Button>}</Space>
    </section>}
    <div className="member-permission-layout">
      <nav className="member-permission-groups" aria-label="权限分组">
        <h3>按业务分组</h3>
        {['', ...groups].map(name => <Button key={name} type={!keyword && activeGroup === name ? 'primary' : 'text'} aria-pressed={!keyword && activeGroup === name} onClick={() => { setGroup(name); setQuery('') }}>{name || '全部权限'} <span>{name ? definitions.filter(item => item.group === name).length : definitions.length}</span></Button>)}
      </nav>
      <section className="member-permission-panel member-permission-board" aria-label="权限项">
        <div className="member-permission-tools">
          <div className="member-permission-titleline"><h3>{keyword ? '跨分组搜索结果' : activeGroup || '全部权限'}</h3><Tag>{visible.length} 项</Tag></div>
          <div className="member-permission-filters">
            <Input type="search" allowClear aria-label="跨分组搜索权限" placeholder="搜索名称、说明或权限键" value={query} onChange={event => setQuery(event.target.value)} />
            <div className="member-permission-checks" role="group" aria-label="权限筛选">
              <Checkbox checked={onlyChanged} onChange={event => setOnlyChanged(event.target.checked)}>仅本次修改</Checkbox>
              <Checkbox checked={onlyRisk} onChange={event => setOnlyRisk(event.target.checked)}>仅高风险</Checkbox>
            </div>
            {mode === 'full' && <Dropdown disabled={locked} trigger={['click']} menu={{ items: [
              ...options.map(([effect, text]) => ({ key: effect, label: effect === 'inherit' ? '全部继承' : effect === 'allow' ? '全部允许' : '全部禁止', onClick: () => batch(effect) , title: text })),
              { type: 'divider' }, ...shortcuts.map(([name, ids]) => ({ key: name, label: name, onClick: () => batch('allow', ids) })),
            ] }}><Button disabled={locked}>批量设置</Button></Dropdown>}
          </div>
          {writable && <Alert type="info" title="继承默认：跟随配置角色；单独允许或禁止：只覆盖这一项。" />}
          {missing.length > 0 && <Alert type="warning" title="权限依赖未满足（不会自动补权）" description={<ul>{missing.map(row => <li key={row.definition.key}>{row.definition.name} 缺少 {row.missing.map(key => <Button key={key} type="link" size="small" onClick={() => locate(key)}>{label(key)}</Button>)}</li>)}</ul>} />}
          {view.invalid.length > 0 && <Alert type="warning" title="草稿含已移除或不适用的设置" description={view.invalid.map(key => <div key={key}>{label(key)} <Button size="small" disabled={locked} onClick={() => update(key, 'inherit')}>移除此设置</Button></div>)} />}
        </div>
        {visible.length > 0 ? <>
          <div className="member-permission-row member-permission-table-head" aria-hidden="true"><span>权限项</span><span>角色默认</span><span>单独设置</span><span>{writable ? '保存后生效' : '当前生效'}</span></div>
          {groups.map(name => {
            const rows = visible.filter(row => row.definition.group === name)
            return rows.length > 0 && <div key={name}>
              {(keyword || activeGroup === '') && <h4 className="member-permission-group-heading">{name}</h4>}
              {rows.map(row => <PermissionRow key={row.definition.key} row={row} locked={locked} changed={changedKeys.has(row.definition.key)} locate={locate} label={label} formId={formId} register={node => { if (node) rowRefs.current.set(row.definition.key, node); else rowRefs.current.delete(row.definition.key) }} update={update} />)}
            </div>
          })}
        </> : <p className="member-permission-empty">没有符合条件的权限。试试其他关键词或取消筛选。</p>}
      </section>
    </div>
    {mode === 'full' && (base.role === 'admin' || base.role === 'operator' || base.role === 'member') && <details className="member-permission-panel member-permission-danger">
      <summary>危险操作</summary>
      {Object.entries(actions).map(([key, [name, description]]) => <div key={key}><span>{description}</span> <Button disabled={locked || (key === 'remove_management' && base.role === 'member')} danger onClick={() => { setError(''); setActionReason(''); setPreview(key as Action) }}>{name}</Button></div>)}
    </details>}
    {mode !== 'read' && <footer className="member-permission-footer" aria-label="草稿操作">
      <div aria-live="polite"><strong>{dirty ? '草稿未保存' : '无未保存修改'}</strong><span> · {view.changes.length} 项变化 · 新增允许 {added.length} / 失去允许 {removed.length}{missing.length || view.invalid.length ? ' · 有依赖或适用性问题' : ''}</span></div>
      <Space wrap><Button disabled={busy || !dirty || stale} onClick={() => void confirmLocal('放弃本次修改？', '还原到当前已保存的角色与单独设置。', () => { setDraft(initialDraft(base)); setReason('') }, '放弃修改')}>放弃本次修改</Button><Button type="primary" disabled={!canPreview} onClick={() => { setError(''); setPreview('save') }}>预览变更</Button></Space>
    </footer>}
    <Modal open={Boolean(preview)} title={action ? actions[action][0] : '核对并保存权限'} okText={action ? `确认${actions[action][0]}` : '确认保存'} cancelText="继续核对"
      confirmLoading={busy} okButtonProps={{ danger: Boolean(action), disabled: locked || !(action ? actionReason : reason).trim() || (!action && !canPreview) }}
      closable={!busy} keyboard={!busy} mask={{ closable: !busy }} onCancel={() => { if (!busy) setPreview(undefined) }} onOk={() => void submit()}>
      <p>{school.name} · {base.display_name}（{base.username}）</p>
      {action ? <p>{actions[action][1]}{dirty && ' 此操作不保存当前草稿。'}</p> : <>
        <p>角色：{roleLabel(base.role)} → {roleLabel(mode === 'full' ? draft.role : base.role)}</p>
        <p>新增允许：{added.map(label).join('、') || '无'}；失去允许：{removed.map(label).join('、') || '无'}</p>
        {!view.effective.size && <Alert type="warning" title="保存后该成员没有可用后台功能，平台仍可恢复。" />}
        <ul className="member-permission-changes">{view.changes.map(row => <li key={row.definition.key}><strong>{row.definition.name}</strong> {row.definition.high_risk && <Tag color="orange">高风险</Tag>}
          <div>单独设置：{effectLabels[baseOverrides.get(row.definition.key) ?? 'inherit']} → {effectLabels[row.setting]}；生效结果：{base.effective_permissions.includes(row.definition.key) ? '允许' : row.definition.applicable_roles.includes(base.role) ? '禁止' : '角色不适用'} → {resultLabels[row.result]}</div>
        </li>)}</ul>
      </>}
      {error && <Alert type="error" title={error} />}
      <label htmlFor={`${formId}-reason`}><RequiredLabel>变更原因</RequiredLabel></label>
      <Input.TextArea aria-required id={`${formId}-reason`} maxLength={500} rows={3} showCount disabled={busy} value={action ? actionReason : reason} onChange={event => (action ? setActionReason : setReason)(event.target.value)} />
    </Modal>
  </>
}

function PermissionRow({ row, locked, changed, label, locate, formId, register, update }: {
  row: ReturnType<typeof permissionView>['rows'][number]; locked: boolean; changed: boolean; label: (key: string) => string; locate: (key: string) => void; formId: string;
  register: (node: HTMLElement | null) => void; update: (key: string, setting: Setting) => void;
}) {
  const { definition, defaultAllowed, setting, result, missing } = row
  const titleId = `${formId}-${definition.id}`
  return <article ref={register} tabIndex={-1} aria-labelledby={titleId} className={`member-permission-row${changed ? ' is-changed' : ''}`}>
    <div className="member-permission-item"><strong id={titleId}>{definition.name}</strong> {definition.high_risk && <Tag color="orange">高风险</Tag>}
      <p>{definition.description}</p>
      {!!missing.length && <p id={`${titleId}-missing`} className="member-permission-missing">缺少依赖：{missing.map(label).join('、')}</p>}
      <details><summary>依赖与权限键</summary><p>依赖：{definition.requires.length ? definition.requires.map(key => <Button key={key} type="link" size="small" onClick={() => locate(key)}>{label(key)}</Button>) : '无'}</p><code>{definition.key}</code></details>
    </div>
    <div className="member-permission-default"><span className="member-permission-column-name">角色默认</span>{defaultAllowed === undefined ? '—' : defaultAllowed ? '默认允许' : '默认禁止'}</div>
    <div className="member-permission-setting"><span className="member-permission-column-name">单独设置</span>
      {row.editable ? <fieldset disabled={locked} aria-describedby={missing.length ? `${titleId}-missing` : undefined}>
        <legend className="member-permission-sr">{definition.name} · 单独设置</legend>
        {options.map(([value, text]) => <label key={value} className={setting === value ? 'is-selected' : undefined}>
          <input type="radio" name={`${titleId}-option`} value={value} aria-label={`${definition.name}${text}`} checked={setting === value} onChange={() => update(definition.key, value)} />{text}
        </label>)}
      </fieldset> : <Tag>{row.unavailable ? '不可配置' : `${effectLabels[setting]} · 只读`}</Tag>}
    </div>
    <div className="member-permission-result"><span className="member-permission-column-name">{row.editable ? '保存后生效' : '当前生效'}</span>
      <Tag color={missing.length ? 'orange' : result === 'allow' ? 'green' : result === 'deny' ? 'red' : 'default'}>{missing.length ? '待补依赖' : resultLabels[result]}</Tag>{changed && <div>本次修改</div>}
    </div>
  </article>
}
