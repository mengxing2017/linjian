import { RequiredLabel } from '../../../shared/required-label'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DownOutlined, RightOutlined } from '@ant-design/icons'
import { Alert, Button, Checkbox, Input, Modal, Select, Space, Spin, Tag } from 'antd'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { browserClient, createSchoolPermissionsClient, type ManagementMember, type MemberPermissions, type School } from './api'
import { applySettings, conflictDraft, draftChanges, effectLabels, initialDraft, overridesOf, permissionView, recommendationKey, resultLabels, roleLabel, serializeOverrides, validPermissionTree, type Draft, type Mode, type Role, type Setting } from './member-permission-draft'
import './member-permission-editor.css'

const permissionsApi = createSchoolPermissionsClient(browserClient)
const actions = { remove_management: ['取消后台职责', '降为仅基础关系，并清空单独设置。'], revoke: ['撤销学校关系', '撤销该成员的学校关系，并清空单独设置。'] } as const
type Action = keyof typeof actions
interface Props { school: School; account: ManagementMember; currentUserId?: string; platformAdmin: boolean; onBack: () => void; onSaved: () => void }
type Catalog = Awaited<ReturnType<typeof permissionsApi.catalog>>
type ActorPermissions = Awaited<ReturnType<typeof permissionsApi.mine>>

export function MemberPermissionEditor(props: Props) {
  const { school, account, currentUserId, platformAdmin, onBack } = props
  const region = useRef<HTMLElement>(null)
  const scope = ['linjian', 'school-members', currentUserId, school.id]
  const catalog = useQuery({ queryKey: [...scope, 'catalog'], queryFn: ({ signal }) => permissionsApi.catalog(school.id, signal) })
  const detail = useQuery({ queryKey: [...scope, 'detail', account.id], queryFn: ({ signal }) => permissionsApi.detail(school.id, account.id, signal) })
  const mine = useQuery({ queryKey: ['linjian', 'school-permissions', currentUserId, school.id], queryFn: ({ signal }) => permissionsApi.mine(school.id, signal), enabled: !platformAdmin && Boolean(currentUserId) })
  useEffect(() => { region.current?.focus() }, [])

  async function reload() {
    const [latest, directory] = await Promise.all([detail.refetch({ throwOnError: true }), catalog.refetch({ throwOnError: true })])
    if (!latest.data || !directory.data || latest.data.catalog_version !== directory.data.catalog_version) throw new Error('权限目录仍在更新，请重新读取后核对。')
    return { latest: latest.data, directory: directory.data }
  }

  function retry() { void Promise.all([catalog.refetch(), detail.refetch()]) }

  return <section className="member-permission-page" aria-label="权限配置" ref={region} tabIndex={-1}>
    <div className="member-permission-scope">
      {catalog.data && detail.data ? <PermissionForm {...props} initial={detail.data} observed={detail.data} catalog={catalog.data} readError={detail.error?.message || catalog.error?.message} loading={detail.isFetching || catalog.isFetching}
        mine={mine.isSuccess && !mine.isFetching ? mine.data : undefined} mineError={mine.isError} retryMine={() => void mine.refetch()} reload={reload} /> : <>
        <div><Button autoInsertSpace={false} onClick={onBack}>取消</Button></div>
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
  const [expanded, setExpanded] = useState<Set<string>>()
  const [query, setQuery] = useState('')
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [onlyRisk, setOnlyRisk] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [reason, setReason] = useState('')
  const [riskConfirmed, setRiskConfirmed] = useState(false)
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
  const tree = validPermissionTree(catalog.tree, definitions) ? catalog.tree : undefined
  const byKey = new Map(definitions.map(item => [item.key, item]))
  const label = (key: string) => byKey.get(key)?.name ?? key
  const view = permissionView(definitions, mode === 'read' ? observed : base, draft, mode)
  const conflictMode = platformAdmin && base.active && base.mode !== 'platform' ? 'full' : !platformAdmin ? 'recommendation' : 'read'
  const rawChanges = draftChanges(base, draft, conflictMode)
  const roleChanged = conflictMode === 'full' && base.role !== draft.role
  const dirty = roleChanged || rawChanges.length > 0
  const stale = conflict || base.catalog_version !== catalog.catalog_version || observed.revision !== base.revision || observed.catalog_version !== base.catalog_version
  const locked = busy || stale || loading || Boolean(readError) || !writable || !tree
  const missing = view.rows.filter(row => row.missing.length)
  const canSave = !locked && dirty && !missing.length && !view.invalid.length
  const categories = tree?.categories ?? []
  const branches = new Map(categories.flatMap(category => category.modules.flatMap(module => module.permission_keys.map(key => [key, { category, module }] as const))))
  const initialBranch = mode === 'recommendation' ? branches.get(recommendationKey) : undefined
  const openNodes = expanded ?? new Set([initialBranch?.category.id ?? categories[0]?.id, initialBranch?.module.id ?? categories[0]?.modules[0]?.id].filter((id): id is string => Boolean(id)))
  const keyword = query.trim().toLowerCase()
  const filtering = Boolean(keyword || onlyChanged || onlyRisk)
  const changedKeys = new Set(view.changes.map(row => row.definition.key))
  const visible = view.rows.filter(({ definition }) => [definition.name, definition.description, definition.key, branches.get(definition.key)?.category.label ?? '', branches.get(definition.key)?.module.label ?? ''].some(value => value.toLowerCase().includes(keyword)) && (!onlyChanged || changedKeys.has(definition.key)) && (!onlyRisk || definition.high_risk))
  const visibleKeys = new Set(visible.map(row => row.definition.key))
  const rowsByKey = new Map(view.rows.map(row => [row.definition.key, row]))
  const added = [...view.effective].filter(key => !base.effective_permissions.includes(key))
  const removed = base.effective_permissions.filter(key => !view.effective.has(key))
  const riskChanges = view.changes.filter(row => row.definition.high_risk && row.result === 'allow' && (!base.effective_permissions.includes(row.definition.key) || (row.setting === 'allow' && !base.overrides.some(item => item.permission_key === row.definition.key && item.effect === 'allow'))))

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
  }, [expanded, onlyChanged, onlyRisk, keyword])

  function locate(key: string) {
    if (!byKey.has(key)) return
    const node = rowRefs.current.get(key)
    if (node && !filtering) { node.focus(); return }
    focusKey.current = key
    const branch = branches.get(key)
    if (branch) setExpanded(new Set([...openNodes, branch.category.id, branch.module.id]))
    setQuery(''); setOnlyChanged(false); setOnlyRisk(false)
  }

  function update(key: string, setting: Setting) { setDraft(previous => ({ ...previous, overrides: applySettings(previous.overrides, [[key, setting]]) })) }

  async function confirmLocal(title: string, description: ReactNode, callback: () => void, okText?: string) {
    const active = capture()
    if (await dialogs.confirm({ title, content: description, okText, cancelText: '继续核对' }) && active()) callback()
  }

  async function back() {
    if (busy || pending.current) return
    if (!dirty) { onBack(); return }
    const active = capture()
    if (await dialogs.confirm({ title: '有未保存修改', content: '返回成员列表后，本次草稿不会保留，已有授权不变。', okText: '不保存并返回', cancelText: '继续编辑', autoFocusButton: 'cancel' }) && active()) onBack()
  }

  function setRole(role: Role) {
    if (locked || mode !== 'full' || role === draft.role) return
    const dropped = [...draft.overrides.keys()].filter(key => !byKey.get(key)?.applicable_roles.includes(role))
    const next = { role, overrides: applySettings(draft.overrides, dropped.map(key => [key, 'inherit'])) } satisfies Draft
    const defaults = definitions.filter(item => item.applicable_roles.includes(role) && !next.overrides.has(item.key) && item.default_by_role[role] !== item.default_by_role[draft.role])
    void confirmLocal(`切换配置角色为${roleLabel(role)}？`, <>
      <p>不再适用的覆盖：{dropped.map(label).join('、') || '无'}</p>
      <p>默认变化：{defaults.map(item => `${item.name}（${item.default_by_role[role] ? '允许' : '禁止'}）`).join('、') || '无'}</p>
      <p>保存前不会影响该成员。</p>
    </>, () => setDraft(next), '切换角色')
  }

  function batch(keys: string[], effect: Setting) {
    if (locked || mode !== 'full') return
    const editable = keys.filter(key => rowsByKey.get(key)?.editable)
    const hidden = editable.filter(key => !visibleKeys.has(key)).length
    const apply = () => setDraft(previous => ({ ...previous, overrides: applySettings(previous.overrides, editable.map(key => [key, effect])) }))
    if (hidden) void confirmLocal('应用到整个目录？', `将 ${editable.length} 个可配置权限设为「${effectLabels[effect]}」，包含筛选隐藏的 ${hidden} 项。仅更新草稿。`, apply, '应用到草稿')
    else apply()
  }

  async function submit() {
    if (!preview || locked || pending.current) return
    const action = preview === 'save' ? undefined : preview
    const explanation = (action ? actionReason : reason).trim()
    if (!explanation || (action ? mode !== 'full' : !canSave || (riskChanges.length > 0 && !riskConfirmed))) return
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

  const latestDefinitions = new Map(comparison?.directory.permissions.map(item => [item.key, item]))
  const nextRole = keepRole ? draft.role : comparison?.latest.role
  const reapplicableKeys = new Set([...selected].filter(key => nextRole && latestDefinitions.get(key)?.applicable_roles.includes(nextRole)))
  const proposed = comparison && conflictDraft(base, draft, comparison.latest, conflictMode, keepRole, reapplicableKeys)
  const canReapply = comparison && validPermissionTree(comparison.directory.tree, comparison.directory.permissions) && getMode(comparison.latest, comparison.directory, platformAdmin, currentUserId, mine) === conflictMode && conflictMode !== 'read'
  const comparedOverrides = comparison && overridesOf(comparison.latest)
  const baseOverrides = overridesOf(base)
  const comparisonKeys = new Set([...rawChanges.map(item => item.key), ...[...(comparedOverrides?.keys() ?? []), ...baseOverrides.keys()].filter(key => comparedOverrides?.get(key) !== baseOverrides.get(key))])
  const action = preview && preview !== 'save' ? preview : undefined
  const saveBlocker = locked ? (busy ? '处理中…' : '暂不可保存') : missing.length ? '请先补齐权限依赖' : view.invalid.length ? '请先移除不适用的设置' : !dirty ? '无未保存修改' : ''

  function renderRow(key: string) {
    const row = rowsByKey.get(key)
    if (!row) return null
    return <PermissionRow key={key} row={row} locked={locked} changed={changedKeys.has(key)} locate={locate} label={label} formId={formId} register={node => { if (node) rowRefs.current.set(key, node); else rowRefs.current.delete(key) }} update={update} />
  }

  function directory(id: string, name: string, keys: string[], level: 'category' | 'module', children: ReactNode) {
    const open = filtering || openNodes.has(id)
    const editable = keys.flatMap(key => { const row = rowsByKey.get(key); return row?.editable ? [row] : [] })
    const count = editable.filter(row => row.result === 'allow').length
    const checked = editable.length > 0 && count === editable.length
    const hidden = editable.filter(row => !visibleKeys.has(row.definition.key)).length
    const panelId = `${formId}-${id}-children`
    return <div key={id} className={`member-permission-branch is-${level}`}>
      <div className="member-permission-directory">
        <Button type="text" size="small" aria-label={`${open ? '收起' : '展开'}${name}`} aria-expanded={open} aria-controls={panelId} disabled={filtering} icon={open ? <DownOutlined /> : <RightOutlined />} onClick={() => {
          const next = new Set(openNodes)
          if (open) next.delete(id); else next.add(id)
          setExpanded(next)
        }} />
        {mode === 'full' ? <Checkbox checked={checked} indeterminate={count > 0 && !checked} aria-checked={count > 0 && !checked ? 'mixed' : checked} disabled={locked || !editable.length} onChange={() => batch(keys, checked ? 'deny' : 'allow')}>{name}</Checkbox> : <strong>{name}</strong>}
        {mode === 'full' && <>
          <span className="member-permission-muted">{count} / {editable.length} 已选{hidden ? ` · 筛选隐藏 ${hidden} 项` : ''}</span>
          {editable.some(row => row.setting !== 'inherit') && <Button type="link" size="small" disabled={locked} aria-label={`恢复${name}角色默认`} onClick={() => batch(keys, 'inherit')}>恢复角色默认</Button>}
        </>}
      </div>
      <div id={panelId} hidden={!open}>{open && children}</div>
    </div>
  }

  return <>
    {contextHolder}
    <div className="member-permission-identity">
      <div><strong>{observed.display_name}</strong> <Tag color={observed.active ? 'green' : 'default'}>{observed.active ? '账号正常' : '账号停用'}</Tag><div>{observed.username} · {school.name}</div></div>
      <Space wrap>
        <span>当前后台角色：<strong>{observed.mode === 'platform' ? '平台管理员' : roleLabel(observed.role)}</strong></span>
        {mode === 'full' && <label htmlFor={`${formId}-role`} className="member-permission-role">配置角色 <Select id={`${formId}-role`} disabled={locked} value={draft.role} onChange={setRole} options={[{ value: 'operator', label: '运营' }, { value: 'admin', label: '学校管理员' }]} /></label>}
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
      <Space wrap><Button onClick={() => adopt(comparison.latest, initialDraft(comparison.latest))}>使用最新配置</Button>{canReapply && <Button type="primary" disabled={!keepRole && !reapplicableKeys.size} onClick={() => adopt(comparison.latest, proposed)}>重新应用所选改动</Button>}</Space>
    </section>}
    {!tree && <Alert type="error" title="权限分类目录缺失或无效，暂不可提交" action={<Button loading={busy} onClick={() => void loadLatest()}>重试读取</Button>} />}
    <div className="member-permission-layout">
      <section className="member-permission-panel member-permission-board" aria-label="权限目录">
        <div className="member-permission-tools">
          <div className="member-permission-filters">
            <Input type="search" allowClear aria-label="搜索权限" placeholder="搜索权限名称或权限键" value={query} onChange={event => setQuery(event.target.value)} />
            <div className="member-permission-checks" role="group" aria-label="权限筛选">
              <Checkbox checked={onlyChanged} onChange={event => setOnlyChanged(event.target.checked)}>仅看修改</Checkbox>
              <Checkbox checked={onlyRisk} onChange={event => setOnlyRisk(event.target.checked)}>仅看高风险</Checkbox>
            </div>
            {tree && <Space wrap>
              <Button disabled={filtering} onClick={() => setExpanded(new Set(categories.flatMap(category => [category.id, ...category.modules.map(module => module.id)])))}>展开全部</Button>
              <Button disabled={filtering} onClick={() => setExpanded(new Set())}>收起全部</Button>
            </Space>}
          </div>
          {missing.length > 0 && <Alert type="warning" title="权限依赖未满足（不会自动补权）" description={<ul>{missing.map(row => <li key={row.definition.key}>{row.definition.name} 缺少 {row.missing.map(key => <Button key={key} type="link" size="small" onClick={() => locate(key)}>{label(key)}</Button>)}</li>)}</ul>} />}
          {view.invalid.length > 0 && <Alert type="warning" title="草稿含已移除或不适用的设置" description={view.invalid.map(key => <div key={key}>{label(key)} <Button size="small" disabled={locked} onClick={() => update(key, 'inherit')}>移除此设置</Button></div>)} />}
        </div>
        {visible.length === 0 ? <p className="member-permission-empty">没有符合条件的权限。试试其他关键词或取消筛选。</p> : tree ? categories.map(category => {
          const keys = category.modules.flatMap(module => module.permission_keys)
          if (!keys.some(key => visibleKeys.has(key))) return null
          return directory(category.id, category.label, keys, 'category', category.modules.map(module => {
            const shown = module.permission_keys.filter(key => visibleKeys.has(key))
            return shown.length ? directory(module.id, module.label, module.permission_keys, 'module', shown.map(renderRow)) : null
          }))
        }) : visible.map(row => renderRow(row.definition.key))}
      </section>
      {mode !== 'read' && <aside className="member-permission-panel member-permission-summary" aria-label="草稿变更摘要">
        <h3>草稿变更摘要</h3>
        <ul>
          <li>新增允许 {added.length} 项</li>
          <li>失去允许 {removed.length} 项</li>
          <li>仅设置变化 {rawChanges.filter(item => !added.includes(item.key) && !removed.includes(item.key)).length} 项</li>
          <li>待补依赖 {missing.length} 项</li>
        </ul>
        {riskChanges.length > 0 && <Tag color="orange">高风险 {riskChanges.length} 项</Tag>}
        {view.changes.length > 0 && <ul className="member-permission-changes">{view.changes.map(({ definition }) => <li key={definition.key}><Button type="link" size="small" onClick={() => locate(definition.key)}>{definition.name}</Button></li>)}</ul>}
      </aside>}
    </div>
    {mode === 'full' && (base.role === 'admin' || base.role === 'operator' || base.role === 'member') && <details className="member-permission-panel member-permission-danger">
      <summary>危险操作</summary>
      {Object.entries(actions).map(([key, [name, description]]) => <div key={key}><span>{description}</span> <Button disabled={locked || (key === 'remove_management' && base.role === 'member')} danger onClick={() => { setError(''); setActionReason(''); setPreview(key as Action) }}>{name}</Button></div>)}
    </details>}
    <footer className="member-permission-footer" aria-label={mode === 'read' ? '查看操作' : '草稿操作'}>
      <Space>
        {mode !== 'read' && <Button type="primary" autoInsertSpace={false} disabled={!canSave} onClick={() => { setError(''); setRiskConfirmed(false); setPreview('save') }}>保存</Button>}
        <Button autoInsertSpace={false} disabled={busy} onClick={() => void back()}>{mode === 'read' ? '关闭' : '取消'}</Button>
      </Space>
      {mode !== 'read' && <div aria-live="polite"><strong>{dirty ? '有未保存修改' : '无未保存修改'}</strong>{dirty && <span> · 新增允许 {added.length} 项 · 失去允许 {removed.length} 项</span>}{saveBlocker && dirty && <div className="member-permission-muted">{saveBlocker}</div>}</div>}
    </footer>
    <Modal open={Boolean(preview)} title={action ? actions[action][0] : '确认保存'} okText={action ? `确认${actions[action][0]}` : '确认保存'} cancelText="继续编辑"
      confirmLoading={busy} okButtonProps={{ danger: Boolean(action), disabled: locked || !(action ? actionReason : reason).trim() || (!action && (!canSave || (riskChanges.length > 0 && !riskConfirmed))) }}
      closable={!busy} keyboard={!busy} mask={{ closable: !busy }} onCancel={() => { if (!busy) setPreview(undefined) }} onOk={() => void submit()}>
      <p>{school.name} · {base.display_name}（{base.username}）</p>
      {action ? <p>{actions[action][1]}{dirty && ' 此操作不保存当前草稿。'}</p> : <>
        <p>角色：{roleLabel(base.role)} → {roleLabel(mode === 'full' ? draft.role : base.role)}</p>
        <p>新增允许：{added.map(label).join('、') || '无'}；失去允许：{removed.map(label).join('、') || '无'}</p>
        {!view.effective.size && <Alert type="warning" title="保存后该成员没有可用后台功能，平台仍可恢复。" />}
        {riskChanges.length > 0 && <Alert type="warning" title="需核对高风险授权" description={<Checkbox checked={riskConfirmed} disabled={busy} onChange={event => setRiskConfirmed(event.target.checked)}>已核对高风险授权：{riskChanges.map(row => row.definition.name).join('、')}</Checkbox>} />}
        <ul className="member-permission-changes">{view.changes.map(row => <li key={row.definition.key}><strong>{branches.get(row.definition.key)?.module.label} · {row.definition.name}</strong> {row.definition.high_risk && <Tag color="orange">高风险</Tag>}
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
  const { definition, setting, result, missing } = row
  const titleId = `${formId}-${definition.id}`
  return <article ref={register} tabIndex={-1} aria-labelledby={titleId} className={`member-permission-row${changed ? ' is-changed' : ''}`}>
    <div className="member-permission-item">
      {row.editable ? <Checkbox checked={result === 'allow'} disabled={locked} aria-describedby={missing.length ? `${titleId}-missing` : undefined} onChange={event => update(definition.key, event.target.checked ? 'allow' : 'deny')}><span id={titleId}>{definition.name}</span></Checkbox> : <><strong id={titleId}>{definition.name}</strong> <Tag>{resultLabels[result]}</Tag></>}
      {definition.high_risk && <Tag color="orange">高风险</Tag>}
      {missing.length > 0 && <Tag id={`${titleId}-missing`} color="orange">待补依赖：{missing.map(label).join('、')}</Tag>}
      {row.editable && setting !== 'inherit' && <Button type="link" size="small" disabled={locked} aria-label={`恢复${definition.name}角色默认`} onClick={() => update(definition.key, 'inherit')}>恢复默认</Button>}
      <details><summary>详情</summary><p>{definition.description}</p><p>依赖：{definition.requires.length ? definition.requires.map(key => <Button key={key} type="link" size="small" onClick={() => locate(key)}>{label(key)}</Button>) : '无'}</p><code>{definition.key}</code></details>
    </div>
  </article>
}
