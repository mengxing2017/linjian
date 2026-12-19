import { permissionCatalog, rolePermissions } from '../../../test/permissions'
import {schoolDefaults} from '../../../test/school'
import { selectOption } from '../../../test/select-option'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Modal } from 'antd'
import { Workspace } from './index'
import './workspace-shell'
import { identity, workspace, requestMultipart } from './api'
import { ApiError } from '../../identity/api'
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { messageAdvertisements, type MessageAdvertisement } from '../message-advertisements/api'
import { schoolChanges } from '../school-changes/api'
import { hotRankingApi } from '../operations/api'
vi.mock('../operations/api', async original => ({
  ...await original<typeof import('../operations/api')>(),
  hotRankingApi: { settings: vi.fn(), recommendations: vi.fn() },
}))
vi.mock('../school-changes/api', () => ({ schoolChanges: { list: vi.fn() } }))
const registrationBlockApi = vi.hoisted(() => ({ registrationBlocks: vi.fn(), cancellationReviews: vi.fn() }))
vi.mock('../miniapp-users/api/client', () => ({ registrationBlocksKey: ['linjian', 'registration-blocks'], registrationBlockApi }))
vi.mock('../message-advertisements/api', async original => ({
  ...await original<typeof import('../message-advertisements/api')>(),
  messageAdvertisements: { current: vi.fn(), history: vi.fn(), create: vi.fn(), saveDraft: vi.fn(), submit: vi.fn(), withdraw: vi.fn(), remove: vi.fn() },
}))
vi.mock('../../school-context/api', async () => ({ schoolsApi: (await import('./api')).workspace }))
vi.mock('../../identity/api', async importOriginal => ({ ...await importOriginal<typeof import('../../identity/api')>(), identity: { ...(await import('./api')).identity, adminLoginCaptcha: async () => ({ id: 'challenge', image_data_url: 'data:image/png;base64,cG5n', expires_at: new Date(Date.now() + 120000).toISOString() }) }, subscribeUnauthorized: () => () => {} }))
const permissions = vi.hoisted(() => ({ mine: vi.fn(), catalog: vi.fn(), members: vi.fn(), candidates: vi.fn(), detail: vi.fn(), save: vi.fn(), action: vi.fn(), recommendation: vi.fn() }))
const blockedWords = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), remove: vi.fn(), order: vi.fn(), commitImport: vi.fn() }))
vi.mock('./api', async original => ({ ...await original<typeof import('./api')>(), browserClient: {}, createSchoolPermissionsClient: () => permissions, createBlockedWordsClient: () => blockedWords, requestMultipart: vi.fn(), identity: { session: vi.fn(), accounts: vi.fn(), create: vi.fn(), createPlatformAdmin: vi.fn(), deletePlatformAdmin: vi.fn(), setPlatformAdminActive: vi.fn(), profile: vi.fn(), update: vi.fn(), reset: vi.fn(), logout: vi.fn() }, workspace: { postManagement: {list: vi.fn()}, schools: vi.fn(), cases: vi.fn(), resolveCase: vi.fn(), reviews: vi.fn(), review: vi.fn(), list: vi.fn(), schoolProfiles:{platform:vi.fn(),detail:vi.fn(),create:vi.fn(),update:vi.fn(),artwork:vi.fn(),branding:vi.fn()}, createSchool: vi.fn(), updateSchool: vi.fn(), setCommentVisibility: vi.fn(), mutate: vi.fn() } }))
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', TestResizeObserver)
configure({ asyncUtilTimeout: 5000 })
afterEach(() => { cleanup(); vi.resetAllMocks() })
import {beforeEach} from 'vitest'
beforeEach(()=>{permissions.mine.mockImplementation(async (school:string)=>{const {user}=await identity.session();const role=user.grants.find(g=>g.school_id===school)?.role??'';return {effective_permissions:rolePermissions(role)}});permissions.catalog.mockResolvedValue({...permissionCatalog,editable:true,uneditable_reason:''});permissions.members.mockResolvedValue({items:[]});permissions.candidates.mockResolvedValue({items:[]});vi.mocked(workspace.postManagement.list).mockImplementation(async (s,f={},signal)=>{const result=await workspace.list(s,'posts','?'+new URLSearchParams({'page[number]':String(f.page??1)}),signal); return {...result,items:[],order_revision:1}});vi.mocked(workspace.cases).mockImplementation((s,q,signal)=>workspace.list(s,'cases',q,signal) as ReturnType<typeof workspace.cases>);vi.mocked(workspace.schoolProfiles.detail).mockImplementation(async id => (await workspace.schools()).find(s => s.id === id)!);vi.mocked(workspace.reviews).mockImplementation((s,q,signal)=>workspace.list(s,'posts',q,signal) as ReturnType<typeof workspace.reviews>);vi.mocked(workspace.schoolProfiles.platform).mockImplementation(async(filters={})=>{const all=await workspace.schools();const filtered=all.filter(s=>!filters.search||s.name.includes(filters.search));const n=filters.page??1;return {items:filtered.slice((n-1)*10,n*10),page:{number:n,size:10,has_more:n*10<filtered.length}}})})
Object.defineProperty(window, 'matchMedia', { writable: true, value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }) })
it('restores the selected school and business page from its URL', async () => {
  vi.mocked(identity.session).mockResolvedValue({csrf:'csrf',user:{id:'u',username:'admin',display_name:'管理员',platform_admin:true,bound_school_id:null,grants:[]}})
  vi.mocked(workspace.schools).mockResolvedValue([{id:'school',name:'测试学校',...schoolDefaults,revision:1,config:{}}])
  vi.mocked(workspace.list).mockResolvedValue({items:[], page:{number:1,size:30,has_more:false}})
  vi.mocked(identity.accounts).mockResolvedValue([])
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}})
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/admin?school=school&view=posts']}><Workspace/></MemoryRouter></QueryClientProvider>)
  const groupsTitle = await screen.findByText('内容管理', { selector: 'h1' })
  expect(within(groupsTitle.parentElement!).getByRole('heading', { name: '内容管理', level: 1 })).toBe(groupsTitle)
  await waitFor(() => expect(workspace.list).toHaveBeenCalledWith('school','posts',expect.any(String),expect.any(AbortSignal)))
  fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '学校管理' }))
  const schoolsTitle = await screen.findByText('学校管理', { selector: 'h1' })
  expect(within(schoolsTitle.parentElement!).getByRole('heading', { name: '学校管理', level: 1 })).toBe(schoolsTitle)
  expect(screen.queryByLabelText('当前学校')).toBeNull()
})

function LocationProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return <><output data-testid="location">{location.search}</output><button onClick={() => navigate(-1)}>返回上一页</button></>
}

function showManagement(view: string, platformAdmin = true, role: 'member' | 'operator' | 'admin' | 'none' = 'admin', schools = [{id:'school',name:'甲学校',...schoolDefaults,revision:1,config:{}}, {id:'other',name:'乙学校',...schoolDefaults,revision:1,config:{}}], otherRole?: 'admin' | 'operator') {
  const grants = role === 'none' ? [] : [{school_id:'school',role}]
  if (otherRole) grants.push({ school_id:'other', role:otherRole })
  vi.mocked(identity.session).mockResolvedValue({csrf:'csrf',user:{id:'u',username:'root',display_name:'Root',platform_admin:platformAdmin,bound_school_id:null,grants}})
  vi.mocked(workspace.schools).mockResolvedValue(schools)
  vi.mocked(workspace.list).mockResolvedValue({items:[]})
  vi.mocked(identity.accounts).mockResolvedValue([
    {id:'u',username:'root',display_name:'平台维护者',platform_admin:true,active:true},
    {id:'ordinary',username:'ordinary',display_name:'本地管理员',platform_admin:false,active:true},
  ])
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}})
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/admin?school=school&view=${view}`]}><Workspace/><LocationProbe/></MemoryRouter></QueryClientProvider>)
}

it.each([
  { role: 'admin', effective: rolePermissions('admin'), canPublish: true },
  { role: 'admin', effective: ['operation.hot-ranking.read'], canPublish: false },
  { role: 'operator', effective: rolePermissions('operator'), canPublish: false },
] as const)('uses the current school permissions for hot ranking as $role (publish: $canPublish)', async ({ role, effective, canPublish }) => {
  permissions.mine.mockResolvedValue({ effective_permissions: [...effective] })
  vi.mocked(hotRankingApi.settings).mockResolvedValue({ week_enabled: true, month_enabled: false, week_limit: 10, month_limit: 10, default_period: 'week', revision: 1 })
  showManagement('hot-ranking-settings', false, role)
  if (role === 'operator') {
    await screen.findByRole('menuitem', { name: '内容管理' })
    expect(screen.queryByRole('menuitem', { name: '热榜设置' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '热榜推荐' })).toBeNull()
    return
  }
  const toggle = await screen.findByRole<HTMLButtonElement>('switch', { name: '启用月榜' })
  expect(screen.getByRole('menuitem', { name: '热榜推荐' })).toBeTruthy()
  expect(toggle.disabled).toBe(!canPublish)
})

it('opens the legacy hot ranking link, protects a settings draft and keeps queries scoped to the selected school', async () => {
  const confirm = vi.spyOn(Modal, 'confirm').mockReturnValue({ destroy: vi.fn(), update: vi.fn() })
  try {
    vi.mocked(hotRankingApi.recommendations).mockResolvedValue({ items: [] })
    vi.mocked(hotRankingApi.settings).mockResolvedValue({ week_enabled: true, month_enabled: false, week_limit: 10, month_limit: 10, default_period: 'week', revision: 1 })
    showManagement('hot-ranking')
    expect(await screen.findByRole('heading', { name: '热榜推荐', level: 1 })).toBeTruthy()
    await waitFor(() => expect(hotRankingApi.recommendations).toHaveBeenCalledWith('school', 'week', 1, undefined, expect.any(AbortSignal)))
    expect(hotRankingApi.settings).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('menuitem', { name: '热榜设置' }))
    expect(await screen.findByRole('heading', { name: '热榜设置', level: 1 })).toBeTruthy()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    fireEvent.click(await screen.findByRole('switch', { name: '启用月榜' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '热榜推荐' }))
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '有未保存的修改' }))
    await act(async () => { await confirm.mock.lastCall?.[0].onCancel?.() })
    expect(screen.getByTestId('location').textContent).toContain('view=hot-ranking-settings')
    await selectOption(screen.getByLabelText('当前学校'), '乙学校')
    expect(confirm).toHaveBeenCalledTimes(2)
    await act(async () => { await confirm.mock.lastCall?.[0].onOk?.() })
    await waitFor(() => expect(hotRankingApi.settings).toHaveBeenLastCalledWith('other', expect.any(AbortSignal)))
    expect(screen.getByTestId('location').textContent).toContain('school=other')
    expect(screen.getByRole('switch', { name: '启用月榜' }).getAttribute('aria-checked')).toBe('false')
  } finally {
    confirm.mockRestore()
  }
})

it.each(['admin', 'operator'] as const)('denies a direct home-entry link for a school %s with stale grants', async role => {
  permissions.mine.mockResolvedValue({ effective_permissions: [...rolePermissions(role), 'operation.home_entry.read', 'operation.home_entry.publish'] })
  showManagement('home-entry-config', false, role)
  expect(await screen.findByText('当前账号没有此功能的访问权限')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '新增入口' })).toBeNull()
})

it('clears only the account filter from the school change review URL', async () => {
  vi.mocked(schoolChanges.list).mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } })
  showManagement('school-changes&school-change-account=student', true, 'none', [])
  fireEvent.click(await screen.findByRole('button', { name: '查看全部账号' }))
  await waitFor(() => expect(screen.getByTestId('location').textContent).not.toContain('school-change-account'))
  expect(screen.getByTestId('location').textContent).toContain('view=school-changes')
  await waitFor(() => expect(schoolChanges.list).toHaveBeenLastCalledWith(expect.objectContaining({ account_id: undefined, page: 1, status: 'pending' }), expect.any(AbortSignal)))
  expect(schoolChanges.list).toHaveBeenCalledWith(expect.objectContaining({ account_id: 'student' }), expect.any(AbortSignal))
})

it('switches the operations report between platform and school contexts', async () => {
  showManagement('operation-reports')
  expect(await screen.findByLabelText('统计学校')).toHaveProperty('value', '甲学校')
  expect(screen.getByLabelText('统计学校')).toHaveProperty('readOnly', true)
  await selectOption(screen.getByLabelText('报表范围'), '平台范围')
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('operation-scope=platform'))
  expect(screen.getByRole('combobox', { name: '统计学校' })).toBeTruthy()
  await selectOption(screen.getByLabelText('报表范围'), '乙学校')
  await waitFor(() => expect(screen.getByLabelText('统计学校')).toHaveProperty('value', '乙学校'))
  expect(screen.getByLabelText('统计学校')).toHaveProperty('readOnly', true)
  expect(screen.getByTestId('location').textContent).not.toContain('operation-scope')
})

it('opens miniapp account governance without a selected school only for platform administrators', async () => {
  registrationBlockApi.registrationBlocks.mockResolvedValue([])
  showManagement('miniapp-account-governance', true, 'none', [])
  await screen.findByRole('heading', { name: '小程序账号治理' })
  await screen.findByText('暂无禁令记录')
  expect(registrationBlockApi.registrationBlocks).toHaveBeenCalledWith(1, {}, expect.any(AbortSignal))
  expect(registrationBlockApi.cancellationReviews).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('当前学校')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '前往用户管理定位账号' }))
  await screen.findByRole('heading', { name: '用户管理' })
  expect(screen.getByText('请先选择学校，或切换到全部学校范围。')).toBeTruthy()
})

it('rejects a school administrator opening miniapp account governance directly', async () => {
  showManagement('miniapp-account-governance', false, 'admin')
  await screen.findByText('当前账号没有此功能的访问权限')
  expect(screen.queryByRole('menuitem', { name: '小程序账号治理' })).toBeNull()
  expect(registrationBlockApi.registrationBlocks).not.toHaveBeenCalled()
  expect(registrationBlockApi.cancellationReviews).not.toHaveBeenCalled()
})

it.each(['posts&subview=comments'])('opens comment reviews within content moderation from %s', async view => {
  showManagement(view, false, 'operator')
  vi.mocked(workspace.list).mockResolvedValue({items:[{id:'comment-1',post_display_label:'评论所属帖子',content:'评论正文',author_name:'评论用户昵称',audit_status:'pending',revision:1}]})
  expect(await screen.findByRole('tab', { name: '评论管理', selected: true })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '内容管理', level: 1 })).toBeTruthy()
  expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: '评论管理' })).toBeNull()
  expect(screen.getByTestId('location').textContent).toBe('?school=school&view=posts&subview=comments')
  await waitFor(() => expect(workspace.list).toHaveBeenCalledWith('school', 'comments', expect.not.stringContaining('status='), expect.any(AbortSignal)))

})

it('preserves comment and post tab URLs through browser history', async () => {
  showManagement('posts&subview=comments', false, 'operator')
  await screen.findByRole('tab', {name: '评论管理', selected: true})
  fireEvent.click(screen.getByRole('tab', { name: '帖子管理' }))
  expect(screen.getByTestId('location').textContent).toBe('?school=school&view=posts&subview=posts')
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }))
  expect(await screen.findByRole('tab', { name: '评论管理', selected: true })).toBeTruthy()
})

it.each([
  { resource: 'posts', permission: 'content.post.read', forbidden: 'comments' },
  { resource: 'comments', permission: 'content.comment.read', forbidden: 'posts' },
])('shows only the permitted $resource content without single-item tabs', async ({ resource, permission, forbidden }) => {
  permissions.mine.mockResolvedValue({ effective_permissions: [permission] })
  showManagement(`posts&subview=${forbidden}`, false, 'operator')
  await waitFor(() => expect(workspace.list).toHaveBeenCalledWith('school', resource, expect.any(String), expect.any(AbortSignal)))
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(workspace.list).not.toHaveBeenCalledWith('school', forbidden, expect.anything(), expect.anything())
})

it('does not redirect the removed comment review URL', async () => {
  showManagement('comments', false, 'member')
  expect(await screen.findByText('页面不存在')).toBeTruthy()
  expect(screen.queryByRole('tab', { name: '评论管理' })).toBeNull()
  expect(workspace.list).not.toHaveBeenCalled()
})

it('separates ordinary accounts and administrators by privilege, not display name or current school', async () => {
  showManagement('accounts')
  expect(await screen.findByText('后台账号列表')).toBeTruthy()
  expect(await screen.findByText('ordinary')).toBeTruthy()
  expect(screen.queryByLabelText('当前学校')).toBeNull()
  expect(screen.queryByText('平台维护者')).toBeNull()
  expect(screen.queryByRole('heading', { name: '学校管理', level: 1 })).toBeNull()
  fireEvent.click(within(screen.getByRole('menu')).getByText('平台管理员', { exact: true }))
  const adminRow = (await screen.findByText('平台维护者')).closest('tr')!
  expect(adminRow).toBeTruthy()
  expect(screen.queryByText('ordinary')).toBeNull()
  expect(screen.queryByRole('button', { name: /^新\s*建$/ })).toBeNull()
  expect(within(adminRow).queryByRole('button', {name:/^编\s*辑$/})).toBeNull()
})

it('requires a new session after resetting the current platform administrator password', async () => {
  showManagement('administrators')
  const adminRow = (await screen.findByText('平台维护者')).closest('tr')!
  fireEvent.click(within(adminRow).getByRole('button', {name:'平台维护者 更多操作'}))
  fireEvent.click(await screen.findByRole('menuitem', {name:'重置密码'}))
  expect(await screen.findByText(/这是当前登录账号/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('新密码（至少12个字符）'), {target:{value:'changed-password'}})
  vi.mocked(identity.reset).mockResolvedValue(undefined as never)
  vi.mocked(identity.session).mockRejectedValue(new ApiError(401, 'session_expired', 'expired'))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name:'确认重置密码'}))
  await waitFor(() => expect(identity.reset).toHaveBeenCalledWith('u','changed-password'))
  expect(await screen.findByText('登录工作空间', {selector:'h1'})).toBeTruthy()
})

it('creates a second administrator through the platform-only action', async () => {
  showManagement('administrators')
  fireEvent.click(await screen.findByRole('button', { name: '新增平台管理员' }))
  const form = within(await screen.findByRole('dialog'))
  fireEvent.change(form.getByLabelText('账号'), { target: { value: 'second-admin' } })
  fireEvent.change(form.getByLabelText('昵称'), { target: { value: '第二位管理员' } })
  fireEvent.change(form.getByLabelText('初始密码（至少12个字符）'), { target: { value: 'test-password-at-least-12' } })
  vi.mocked(identity.createPlatformAdmin).mockResolvedValue({ id: 'second', platform_admin: true })
  fireEvent.click(form.getByRole('button', { name: /^创\s*建$/ }))
  await waitFor(() => expect(identity.createPlatformAdmin).toHaveBeenCalledWith({
    username: 'second-admin', display_name: '第二位管理员', password: 'test-password-at-least-12',
  }))
  expect(identity.create).not.toHaveBeenCalled()
})

it('blocks self deletion and refreshes server eligibility after a concurrent change', async () => {
  showManagement('administrators')
  const current = { id: 'u', username: 'root', platform_admin: true, active: true, can_delete: false }
  const second = { id: 'second', username: 'second-admin', platform_admin: true, active: true, can_delete: true }
  vi.mocked(identity.accounts).mockResolvedValue([current, second])
  expect(await screen.findByText('不能删除自己的管理员账号')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '删除 root' }).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('搜索账号或昵称'), { target: { value: 'second-admin' } })
  const remove = screen.getByRole<HTMLButtonElement>('button', { name: '删除 second-admin' })
  await waitFor(() => expect(remove.disabled).toBe(false))
  fireEvent.click(remove)
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText('删除平台管理员「second-admin」？')).toBeTruthy()
  expect(identity.deletePlatformAdmin).not.toHaveBeenCalled()
  vi.mocked(identity.deletePlatformAdmin).mockImplementation(async () => {
    vi.mocked(identity.accounts).mockResolvedValue([
      current, { ...second, can_delete: false, delete_disabled_reason: 'last_platform_admin' },
    ])
    throw new ApiError(409, 'last_platform_admin', '有效管理员人数已变化')
  })
  fireEvent.click(dialog.getByRole('button', { name: '确认删除' }))
  expect(await screen.findByText('平台至少需要保留一位有效管理员')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '删除 second-admin' }).disabled).toBe(true)
  expect(identity.deletePlatformAdmin).toHaveBeenCalledOnce()
})

it('rejects a school administrator opening school management directly', async () => {
  showManagement('schools', false, 'admin')
  await screen.findByText('当前账号没有此功能的访问权限')
  expect(screen.queryByRole('menuitem', { name: '学校管理' })).toBeNull()
  expect(screen.queryByRole('button', { name: /^新\s*建$/ })).toBeNull()
  expect(workspace.schoolProfiles.platform).not.toHaveBeenCalled()
})

it('toggles another administrator from the list and blocks changing own status', async () => {
  showManagement('administrators')
  const current = { id: 'u', username: 'root', platform_admin: true, active: true }
  const other = { id: 'second', username: 'second-admin', platform_admin: true, active: true }
  vi.mocked(identity.accounts).mockResolvedValue([current, other])
  vi.mocked(identity.setPlatformAdminActive).mockImplementation(async (_, active) => {
    vi.mocked(identity.accounts).mockResolvedValue([current, { ...other, active }])
    return null
  })
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: '停用 root' })).disabled).toBe(true)
  for (const [action, active] of [['停用', false], ['启用', true]] as const) {
    const toggle = await screen.findByRole<HTMLButtonElement>('button', { name: `${action} second-admin` })
    await waitFor(() => expect(toggle.disabled).toBe(false))
    fireEvent.click(toggle)
    const confirmation = within(await screen.findByRole('dialog'))
    fireEvent.click(confirmation.getByRole('button', { name: `确认${action}` }))
    await waitFor(() => expect(identity.setPlatformAdminActive).toHaveBeenLastCalledWith('second', active))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
})

it('updates the current nickname through the personal center', async () => {
  showManagement('administrators')
  await screen.findByText('平台管理员列表')
  fireEvent.click(screen.getByRole('button', { name: '账号菜单' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '个人中心' }))
  const form = within(await screen.findByRole('dialog'))
  const nickname = form.getByLabelText('昵称')
  expect(nickname).toHaveProperty('value', 'Root')
  fireEvent.change(nickname, { target: { value: '新昵称' } })
  vi.mocked(identity.profile).mockImplementation(async display_name => {
    const session = await identity.session()
    vi.mocked(identity.session).mockResolvedValue({ ...session, user: { ...session.user, display_name } })
    return { display_name }
  })
  fireEvent.click(form.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(identity.profile).toHaveBeenCalledWith('新昵称'))
  await waitFor(() => expect(within(screen.getByRole('button', { name: '账号菜单' })).getByText('新昵称')).toBeTruthy())
})

it('searches and paginates schools, and opens school profile for the selected row', async () => {
  showManagement('schools', true, 'admin', Array.from({length:12}, (_, index) => ({id:`s${index}`,name:`学校-${index}`,...schoolDefaults,revision:1,config:{}})))
  expect(await screen.findByText('学校-0')).toBeTruthy()
  expect(screen.queryByText('学校-11')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'下一页'}))
  expect(await screen.findByText('学校-11')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('搜索名称、简称或区域'), {target:{value:'学校-11'}})
  const row = (await screen.findByText('学校-11')).closest('tr')!
  fireEvent.click(within(row).getByRole('button', {name:'资料 学校-11'}))
  expect(await screen.findByLabelText('名称')).toHaveProperty('value','学校-11')
  expect(screen.getAllByRole('heading', { name: '学校资料', level: 1 })).toHaveLength(1)
  expect(screen.queryByText('学校-11 · 学校资料')).toBeNull()
})

it('shows account grants across schools and saves global account state without a school id', async () => {
  showManagement('accounts')
  vi.mocked(workspace.list).mockImplementation(async school => ({items:[{id:'ordinary',role: school === 'school' ? 'admin' : 'operator'}]}))
  // Scope role queries to the account row/dialog: scanning the entire Ant Design
  // workspace repeatedly computes accessible names and styles for every button.
  const row = within((await screen.findByText('ordinary')).closest('tr')!)
  fireEvent.click(row.getByRole('button', {name:/详\s*情/}))
  expect(await screen.findByText('甲学校 · 学校管理员')).toBeTruthy()
  expect(await screen.findByText('乙学校 · 运营')).toBeTruthy()
  const details = screen.getByRole('dialog')
  fireEvent.click(within(details).getByRole('button', {name:'Close'}))
  await waitFor(() => expect(details.isConnected).toBe(false))
  fireEvent.click(row.getByRole('button', {name:'本地管理员 更多操作'}))
  fireEvent.click(await screen.findByRole('menuitem', {name:'编辑'}))
  const editor = within(screen.getByRole('dialog'))
  await selectOption(editor.getByLabelText('账号状态（全平台）'), '停用')
  fireEvent.click(editor.getByRole('button', {name:/^保\s*存$/}))
  await waitFor(() => expect(identity.update).toHaveBeenCalledWith('ordinary', {display_name:'本地管理员',active:false}))
})

it.each(['member','operator'] as const)('blocks school profile and member administration for %s even through a direct URL', async role => {
  showManagement('settings',false,role)
  await screen.findByLabelText('当前学校')
  await waitFor(() => expect(workspace.schools).toHaveBeenCalled())
  expect(screen.queryByRole('menuitem', {name:'学校资料'})).toBeNull()
  expect(screen.queryByRole('menuitem', {name:'学校成员与权限'})).toBeNull()
  expect(screen.queryByLabelText('名称')).toBeNull()
  expect(screen.queryByRole('menuitem', {name:'后台账号'})).toBeNull()
})

it('loads members through the server-paginated permission protocol', async () => {
  showManagement('members')
  await waitFor(() => expect(permissions.members).toHaveBeenCalledWith('school', expect.objectContaining({page:1}), expect.any(AbortSignal)))
  expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual(['姓名 / 账号','角色','状态','单独配置','最近变更','操作'])
})

function ownPermissions(role: string, effective: string[] = ['operation.hot-ranking.read']) {
  return { id:'u', school_id:'school', display_name:'本人账号', username:'root', role, catalog_version:permissionCatalog.catalog_version, effective_permissions:effective }
}

it.each(['admin', 'operator'] as const)('shows only effective own permissions through the members link for %s', async role => {
  permissions.mine.mockResolvedValue(ownPermissions(role))
  showManagement('members', false, role)
  expect(await screen.findByRole('heading', { name:'我的权限' })).toBeTruthy()
  expect(await screen.findByText('本人账号 / root')).toBeTruthy()
  expect(screen.getByRole('menuitem', { name:'我的权限' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name:'学校成员与权限' })).toBeNull()
  expect(screen.getByText('查看本校热榜')).toBeTruthy()
  expect(screen.queryByText('管理本校热榜')).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByRole('button', { name:'保存' })).toBeNull()
  for (const request of [permissions.members, permissions.candidates, permissions.detail, permissions.save, permissions.action, permissions.recommendation]) expect(request).not.toHaveBeenCalled()
})

it('refreshes mismatched versions before showing effective permissions', async () => {
  permissions.mine.mockResolvedValueOnce({ ...ownPermissions('admin', ['operation.hot-ranking.manage']), catalog_version:'old' }).mockResolvedValue(ownPermissions('admin'))
  showManagement('members', false, 'admin')
  expect(await screen.findByText('查看本校热榜')).toBeTruthy()
  expect(permissions.mine).toHaveBeenCalledTimes(2)
  expect(permissions.catalog).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('管理本校热榜')).toBeNull()
})

it('opens my permissions from navigation and isolates snapshots when switching schools', async () => {
  let resolveOther: (snapshot: ReturnType<typeof ownPermissions>) => void = () => {}
  permissions.mine.mockImplementation((school: string) => school === 'school'
    ? Promise.resolve(ownPermissions('admin')) : new Promise(resolve => { resolveOther = resolve }))
  showManagement('schools', false, 'admin', undefined, 'operator')
  fireEvent.click(await screen.findByRole('menuitem', { name:'我的权限' }))
  expect(await screen.findByText('查看本校热榜')).toBeTruthy()
  await selectOption(screen.getByLabelText('当前学校'), '乙学校')
  await waitFor(() => expect(permissions.mine).toHaveBeenLastCalledWith('other', expect.any(AbortSignal)))
  expect(screen.queryByText('查看本校热榜')).toBeNull()
  await act(async () => resolveOther({ ...ownPermissions('operator', ['school.profile.read']), school_id:'other' }))
  expect(await screen.findByText('查看学校后台资料')).toBeTruthy()
  expect(screen.queryByText('查看本校热榜')).toBeNull()
  expect(permissions.members).not.toHaveBeenCalled()
})

it('does not show cached or mismatched-account data when own permissions cannot be loaded', async () => {
  permissions.mine.mockRejectedValueOnce(new Error('permissions unavailable'))
    .mockResolvedValue({ ...ownPermissions('admin'), id:'another-account' })
  showManagement('members', false, 'admin')
  expect(await screen.findByText('无法读取本人权限')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name:/重\s*试/ }))
  await waitFor(() => expect(permissions.mine).toHaveBeenCalledTimes(2))
  expect(await screen.findByText('无法读取本人权限')).toBeTruthy()
  expect(screen.queryByText('本人账号 / root')).toBeNull()
  expect(permissions.catalog).not.toHaveBeenCalled()
})

it('keeps school profile scoped after moving it into platform functions', async () => {
  showManagement('settings', false, 'admin')
  expect(await screen.findByLabelText('名称')).toBeTruthy()
  expect(screen.getByLabelText('当前学校')).toBeTruthy()
  expect(screen.queryByText('范围：全平台')).toBeNull()
})

it('rejects direct global identity URLs without fetching global accounts', async () => {
  showManagement('accounts', false, 'operator')
  expect(await screen.findByText('当前账号没有此功能的访问权限')).toBeTruthy()
  expect(identity.accounts).not.toHaveBeenCalled()
})

it('shows a clear error for unknown navigation instead of an unrelated page', async () => {
  showManagement('does-not-exist')
  expect(await screen.findByText('页面不存在')).toBeTruthy()
  expect(workspace.list).not.toHaveBeenCalled()
})

it('explains missing school management permission for an ordinary member at the default entry', async () => {
  showManagement('', false, 'member')
  expect(await screen.findByText('当前账号没有该学校的后台管理权限，请联系平台管理员。')).toBeTruthy()
  expect(screen.queryByText('页面不存在')).toBeNull()
  expect(workspace.list).not.toHaveBeenCalled()
})

it('shows audit details without mutation actions', async () => {
  showManagement('audit', true)
  vi.mocked(workspace.list).mockResolvedValue({ items: [{ id: 'audit-1', action: 'school.updated', detail: { revision: 3 } }] })
  const row = within((await screen.findByText('school.updated')).closest('tr')!)
  fireEvent.click(row.getByRole('button', { name: /详\s*情/ }))
  const detail = within(await screen.findByRole('dialog'))
  expect(detail.getByText(/"revision":3/)).toBeTruthy()
  expect(detail.queryByRole('button', { name: /^保\s*存$/ })).toBeNull()
  expect(workspace.mutate).not.toHaveBeenCalled()
})

it.each(['audit', 'source-bindings'])('rejects a school administrator opening %s directly', async (view) => {
  showManagement(view, false, 'admin')
  expect(await screen.findByText('当前账号没有此功能的访问权限')).toBeTruthy()
  expect(workspace.list).not.toHaveBeenCalled()
})

function advertisementFixture(): MessageAdvertisement {
  const document = JSON.parse(readFileSync(new NodeURL('../../../../../../../api-contract/fixtures/message-advertisement-current.json', import.meta.url), 'utf8'))
  return { id: document.data.id, ...document.data.attributes, school_id: 'school' }
}

it.each([
  { platform: true, role: 'none' },
  { platform: true, role: 'operator' },
  { platform: true, role: 'member' },
  { platform: false, role: 'admin' },
] as const)('assembles advertisement management for platform=$platform with $role school grant', async ({ platform, role }) => {
  const config = advertisementFixture()
  const content = '【广告】新增草稿'
  const editedContent = '【广告】修改草稿'
  const candidate = { ...config.current_revision!, id: 'candidate', content, status: 'draft' as const, decision: null }
  const created = { ...config, current_revision: null, candidate }
  const saved = { ...created, version: '4', candidate: { ...candidate, content: editedContent } }
  const submitted = { ...saved, version: '5', candidate: { ...saved.candidate, status: 'pending' as const } }
  const withdrawn = { ...submitted, version: '6', candidate: null }
  vi.mocked(messageAdvertisements.current).mockResolvedValue(null)
  vi.mocked(messageAdvertisements.history).mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } })
  vi.mocked(messageAdvertisements.create).mockResolvedValue(created)
  vi.mocked(messageAdvertisements.saveDraft).mockResolvedValue(saved)
  vi.mocked(messageAdvertisements.submit).mockResolvedValue(submitted)
  vi.mocked(messageAdvertisements.withdraw).mockResolvedValue(withdrawn)
  vi.mocked(messageAdvertisements.remove).mockResolvedValue({ ...withdrawn, deleted_at: '2026-12-06T00:00:00Z' })
  if (platform) permissions.mine.mockResolvedValue({ effective_permissions: [] })
  showManagement('message-advertisements', platform, role)
  await screen.findByText('暂无已通过广告，原消息正常推送')
  fireEvent.click(screen.getByRole('button', { name: '新建文案' }))
  const editor = screen.getByLabelText('广告文案')
  expect(editor).toHaveProperty('disabled', false)
  fireEvent.change(editor, { target: { value: content } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await waitFor(() => expect(messageAdvertisements.create).toHaveBeenCalledWith('school', content))
  await screen.findByRole('button', { name: '提交平台审核' })
  fireEvent.click(screen.getByRole('button', { name: '编辑草稿' }))
  fireEvent.change(screen.getByLabelText('广告文案'), { target: { value: editedContent } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await waitFor(() => expect(messageAdvertisements.saveDraft).toHaveBeenCalledWith('school', created, editedContent))
  await waitFor(() => expect(screen.getByRole('button', { name: '提交平台审核' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '提交平台审核' }))
  await waitFor(() => expect(messageAdvertisements.submit).toHaveBeenCalledWith('school', saved, saved.candidate))
  await screen.findByText(/· 待平台审核/)
  expect(screen.queryByRole('button', { name: '编辑草稿' })).toBeNull()
  expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '撤回候选' }))
  await waitFor(() => expect(messageAdvertisements.withdraw).toHaveBeenCalledWith('school', submitted, submitted.candidate))
  fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除本校广告' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(messageAdvertisements.remove).toHaveBeenCalledWith('school', withdrawn))
  await waitFor(() => expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull())
}, 15000)

it.each([
  { role: 'admin', effective: ['school.message_advertisement.read'], denied: false },
  { role: 'admin', effective: ['school.message_advertisement.manage'], denied: true },
  { role: 'operator', effective: rolePermissions('admin'), denied: true },
  { role: 'member', effective: rolePermissions('admin'), denied: true },
] as const)('preserves ordinary $role advertisement restrictions with permissions $effective', async ({ role, effective, denied }) => {
  permissions.mine.mockResolvedValue({ effective_permissions: effective })
  vi.mocked(messageAdvertisements.current).mockResolvedValue(advertisementFixture())
  vi.mocked(messageAdvertisements.history).mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } })
  showManagement('message-advertisements', false, role)
  if (denied) {
    await screen.findByText('当前账号没有此功能的访问权限')
    expect(messageAdvertisements.current).not.toHaveBeenCalled()
  } else {
    await screen.findByText('通过时间：2026-11-24 08:00:00')
    expect(screen.queryByLabelText('广告文案')).toBeNull()
  }
  for (const name of ['编辑文案', '保存草稿', '提交平台审核', '撤回候选', '更多操作']) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
  for (const action of ['create', 'saveDraft', 'submit', 'withdraw', 'remove'] as const) {
    expect(messageAdvertisements[action]).not.toHaveBeenCalled()
  }
})

function prepareBlockedWords() {
  const items = ['词条甲', '词条乙'].map((word, index) => ({ id: `word-${index}`, school_id: null, word, remark: '', active: true, revision: 2, sort_order: index }))
  blockedWords.list.mockResolvedValue({ id: 'catalog', items, order_revision: 7, has_more: false })
  return items
}

it('assembles platform blocked-word upload, preview and import without a school grant', async () => {
  prepareBlockedWords()
  const preview = { id: 'import', digest: 'digest', rows: [{ row: 2, word: '导入词条', remark: '', active: true }], errors: [], expires_at: '2026-12-07T00:00:00Z' }
  vi.mocked(requestMultipart).mockResolvedValue(preview)
  showManagement('platform-blocked-words', true, 'none')
  await screen.findByText('词条甲')
  const upload = screen.getByRole('button', { name: /^导\s*入$/ }).closest('.ant-upload')!.querySelector('input')!
  expect(upload.disabled).toBe(false)
  const file = new File(['屏蔽词,备注,状态\n导入词条,,启用'], 'words.csv', { type: 'text/csv' })
  fireEvent.change(upload, { target: { files: [file] } })
  await screen.findByText('有效词条 1 条；错误 0 条。全部通过后才能提交。')
  expect(screen.getByText('导入后，启用状态的词条对所有学校生效。')).toBeTruthy()
  expect(requestMultipart).toHaveBeenCalledWith('/api/v1/platform/blocked-word-imports', file)
  fireEvent.click(screen.getByRole('button', { name: '确认导入' }))
  await waitFor(() => expect(blockedWords.commitImport).toHaveBeenCalledWith(undefined, preview.id, preview.digest))
})

it('assembles platform blocked-word deletion without a school grant', async () => {
  prepareBlockedWords()
  showManagement('platform-blocked-words', true, 'none')
  const remove = await screen.findByRole('button', { name: '删除 词条甲' })
  expect(remove).toHaveProperty('disabled', false)
  fireEvent.click(remove)
  fireEvent.click(within(await screen.findByRole('tooltip')).getByRole('button', { name: 'OK' }))
  await waitFor(() => expect(blockedWords.remove).toHaveBeenCalledWith(undefined, 'word-0', 2))
})

it('assembles platform blocked-word ordering by buttons and drag without a school grant', async () => {
  prepareBlockedWords()
  showManagement('platform-blocked-words', true, 'none')
  const page = within((await screen.findByText('词条甲')).closest('section')!)
  fireEvent.click(page.getByRole('button', { name: '排序模式' }))
  await waitFor(() => expect(blockedWords.list).toHaveBeenLastCalledWith(undefined, false, '', 'all', 1, true))
  await act(async () => { fireEvent.click(page.getByRole('button', { name: '下移 词条甲' })) })
  await waitFor(() => expect(blockedWords.order).toHaveBeenCalledTimes(1))
  expect(blockedWords.order).toHaveBeenLastCalledWith(undefined, ['word-1', 'word-0'], 7)
  await act(async () => { fireEvent.click(page.getByRole('button', { name: '上移 词条乙' })) })
  await waitFor(() => expect(blockedWords.order).toHaveBeenCalledTimes(2))
  const first = page.getByText('词条甲').closest('tr')!
  const second = page.getByText('词条乙').closest('tr')!
  expect(first.draggable).toBe(true)
  fireEvent.dragStart(first)
  fireEvent.dragOver(second)
  await act(async () => { fireEvent.drop(second) })
  await waitFor(() => expect(blockedWords.order).toHaveBeenCalledTimes(3))
  expect(blockedWords.order).toHaveBeenLastCalledWith(undefined, ['word-1', 'word-0'], 7)
}, 15000)

it.each([true, false])('keeps the school global blocked-word view read-only for platform=%s', async platform => {
  prepareBlockedWords()
  showManagement('blocked-words', platform, 'admin')
  await screen.findByText('词条甲')
  await selectOption(screen.getByLabelText('范围'), '平台词条（只读）')
  await screen.findByText('平台屏蔽词（只读）')
  expect(blockedWords.list).toHaveBeenLastCalledWith('school', true, '', 'all', 1, false)
  for (const name of [/^导\s*入$/, '添加屏蔽词', '排序模式', '删除 词条甲', '编辑 词条甲']) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
  expect(screen.getByText('词条甲').closest('tr')).toHaveProperty('draggable', false)
  for (const action of ['save', 'remove', 'order', 'commitImport'] as const) expect(blockedWords[action]).not.toHaveBeenCalled()
  expect(requestMultipart).not.toHaveBeenCalled()
})

it('does not grant school blocked-word import, deletion or ordering with only read and write permissions', async () => {
  prepareBlockedWords()
  permissions.mine.mockResolvedValue({ effective_permissions: ['school.blocked_word.read', 'school.blocked_word.write'] })
  showManagement('blocked-words', false, 'admin')
  await screen.findByText('词条甲')
  expect(screen.getByRole('button', { name: /^导\s*入$/ }).closest('.ant-upload')!.querySelector('input')).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: '删除 词条甲' })).toHaveProperty('disabled', true)
  expect(screen.queryByRole('button', { name: '排序模式' })).toBeNull()
  expect(screen.getByText('词条甲').closest('tr')).toHaveProperty('draggable', false)
})
