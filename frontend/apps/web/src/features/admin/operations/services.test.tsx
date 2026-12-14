import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PermissionFixture } from '../../../test/permissions'
import { selectOption } from '../../../test/select-option'
import { OperationServices } from './services'
import { SchoolPermissionsContext } from '../workspace/permissions-context'
import { serviceApi, type TargetVersion } from './api'
vi.mock('./api',()=>({serviceApi:{list:vi.fn(),icons:vi.fn(),postOptions:vi.fn(),listVisibility:vi.fn(),setVisibility:vi.fn(),save:vi.fn(),decision:vi.fn(),tags:vi.fn(),saveTag:vi.fn()}}))
vi.mock('./media-picker',()=>({MediaPicker:({onBusyChange}:{onBusyChange?:(busy:boolean)=>void})=> <div>本校服务素材<button onClick={()=>onBusyChange?.(true)}>模拟图片上传</button></div>}))
vi.mock('../../school-context',()=>({useSchools:()=>({data:[{id:'school',name:'学校'}]})}))
class Resize { observe(){} unobserve(){} disconnect(){} }
vi.stubGlobal('ResizeObserver',Resize)
Object.defineProperty(window,'matchMedia',{writable:true,value:()=>({matches:false,addListener:vi.fn(),removeListener:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn()})})
beforeEach(()=>{
  vi.clearAllMocks()
  vi.mocked(serviceApi.tags).mockResolvedValue({ id: 'current', items: [{ id: 'category', name: '学习工具', sort_order: 10, archived: false, revision: 0 }] })
  vi.mocked(serviceApi.icons).mockResolvedValue({ id: 'v1', items: [{ name: 'service', label: '通用服务', group: '通用功能' }, { name: 'school', label: '校园', group: '教育就业' }] })
  vi.mocked(serviceApi.list).mockResolvedValue({id:'current',token:'1:0',items:[{id:'entry',revision:1,title:'校园图书服务',subtitle:'查询图书',badge:'',image_ref:{kind:'builtin',name:'service'},note:null,action:{kind:'none'},active:true,featured:true,sort_order:0,starts_at:null,ends_at:null,school_id:null,versions:[],target_version_id:null}]})
  vi.mocked(serviceApi.listVisibility).mockResolvedValue({id:'current',token:'1:0',items:[],has_more:false})
})
afterEach(cleanup)
afterEach(() => vi.restoreAllMocks())

it('lets the platform rename, reorder and archive a category tag', async () => {
  vi.mocked(serviceApi.saveTag).mockResolvedValue({ id: 'category', name: '校园活动', sort_order: 10, archived: true, revision: 1 })
  show(<OperationServices />, 'admin')
  fireEvent.click(screen.getByRole('button', { name: '服务分类标签' }))
  const drawer = within(await screen.findByRole('dialog'))
  await drawer.findByText('学习工具')
  fireEvent.click(drawer.getByRole('button', { name: /编\s*辑/ }))
  fireEvent.change(drawer.getByLabelText('标签名称'), { target: { value: '校园活动' } })
  fireEvent.click(drawer.getByRole('switch', { name: '归档标签' }))
  fireEvent.click(drawer.getByRole('button', { name: '保存标签' }))
  await waitFor(() => expect(serviceApi.saveTag).toHaveBeenCalledWith({ name: '校园活动', sort_order: 10, archived: true, revision: 0 }, 'category'))
})

it('creates and selects a typed category from a school service editor for platform admins', async () => {
  vi.mocked(serviceApi.saveTag).mockResolvedValue({ id: 'new-category', name: '校园活动', sort_order: 0, archived: false, revision: 0 })
  show(<SchoolPermissionsContext.Provider value={{ platform: true, effective: [] }}><OperationServices school="school" /></SchoolPermissionsContext.Provider>)
  expect(screen.getByRole('button', { name: '服务分类标签' })).toHaveProperty('disabled', false)
  await openNewService()
  const drawer = await fillEntry()
  fireEvent.click(drawer.getByRole('button', { name: '新增分类' }))
  fireEvent.change(drawer.getByLabelText('新分类名称'), { target: { value: ' 校园活动 ' } })
  fireEvent.click(drawer.getByRole('button', { name: '创建并选中' }))
  await drawer.findByText('校园活动')
  expect(serviceApi.saveTag).toHaveBeenCalledExactlyOnceWith({ name: '校园活动', sort_order: 0, archived: false, revision: 0 })
  expect(serviceApi.save).not.toHaveBeenCalled()
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(serviceApi.save).toHaveBeenCalledWith('school', 'home-shortcuts', expect.objectContaining({ category_tag_id: 'new-category' }), undefined))
})

it('lets school admins select categories within their existing permissions', async () => {
  show(<OperationServices school="school" />, 'admin')
  expect(screen.queryByRole('button', { name: '服务分类标签' })).toBeNull()
  await openNewService()
  const drawer = await fillEntry()
  expect(drawer.queryByRole('button', { name: '新增分类' })).toBeNull()
  await selectOption(drawer.getByRole('combobox', { name: '服务分类' }), '学习工具')
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(serviceApi.save).toHaveBeenCalledWith('school', 'home-shortcuts', expect.objectContaining({ category_tag_id: 'category' }), undefined))
})

async function openNewService() {
  const button = screen.getByRole('button', { name: '新增服务入口' })
  await waitFor(() => expect(button).toHaveProperty('disabled', false))
  fireEvent.click(button)
}

it.each([
  ['draft', '提交审核', 'submit', '外部动作已提交审核'],
  ['pending', '批准', 'approve', '外部动作已批准'],
  ['pending', '驳回', 'reject', '外部动作已驳回'],
  ['approved', '撤回', 'withdraw', '外部动作已撤回'],
] as const)('confirms the %s target action without accepting a duplicate decision', async (state, label, decision, success) => {
  const version: TargetVersion = { id: 'version', entry_id: 'target', revision: 2, version_number: 1, content_digest: 'digest', state, reviews: [], config: { action: { kind: 'mini_program', short_link: 'mp://FixtureToken' } } }
  const entry = { id: 'target', revision: 1, target_version_id: version.id, versions: [version] }
  vi.mocked(serviceApi.list).mockResolvedValue({ id: 'current', token: '1:0', items: [entry] } as Awaited<ReturnType<typeof serviceApi.list>>)
  vi.spyOn(globalThis, 'prompt').mockReturnValue('核验完成')
  show(<OperationServices />, 'admin')
  const actionName = new RegExp(label.split('').join('\\s*'))
  const inMenu = decision === 'reject' || decision === 'withdraw'
  if (inMenu) fireEvent.click(await screen.findByRole('button', { name: /更\s*多/ }))
  const submit = await screen.findByRole(inMenu ? 'menuitem' : 'button', { name: actionName })
  fireEvent.click(submit); fireEvent.click(submit)
  await screen.findByText(success)
  expect(serviceApi.decision).toHaveBeenCalledExactlyOnceWith('target', 1, 'version', 2, decision, '核验完成')
})

function show(node:React.ReactNode,role='operator'){render(<PermissionFixture role={role}><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>{node}</QueryClientProvider></PermissionFixture>)}
async function fillEntry(name = '校园入口') {
  const drawer = within(await screen.findByRole('dialog'))
  fireEvent.change(drawer.getByLabelText('入口名称'), { target: { value: name } })
  fireEvent.click(drawer.getByRole('radio', { name: '站内页面' }))
  return drawer
}
it('keeps school operators read-only without hiding the new service capability',async()=>{
  show(<OperationServices school="school"/>)
  await screen.findByText('校园图书服务')
  expect(screen.queryByRole('button',{name:'新增服务入口'})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:/查\s*看/}))
  const drawer=within(await screen.findByRole('dialog'))
  expect(drawer.queryByRole('button',{name:/保\s*存/})).toBeNull()
  expect(drawer.getByLabelText('入口名称').closest('fieldset')).toHaveProperty('disabled',true)
  expect(serviceApi.save).not.toHaveBeenCalled()
})
it('confirms a newly created service entry and closes its editor', async () => {
  vi.mocked(serviceApi.list).mockResolvedValue({ id: 'current', token: '1:0', items: [] })
  show(<OperationServices />, 'admin')
  await openNewService()
  const drawer = await fillEntry()
  expect(drawer.queryByText(/副标题|角标|开始时间|预览未保存配置|首页精选/)).toBeNull()
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await screen.findByText('服务入口已创建')
  expect(serviceApi.save).toHaveBeenCalledWith(undefined, 'home-shortcuts', expect.objectContaining({ image_ref: { kind: 'builtin', name: 'service' }, active: false, featured: false }), undefined)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})


it('confirms edits to a service entry without claiming approval', async () => {
  const entry = { id: 'entry', revision: 1, title: '配置', subtitle: '', badge: '', active: true, featured: true, sort_order: 0, image_ref: { kind: 'builtin' as const, name: 'school' }, action: { kind: 'none' as const }, school_id: null, note: null, target_version_id: null, versions: [], starts_at: null, ends_at: null }
  vi.mocked(serviceApi.list).mockResolvedValue({ id: 'current', token: '1:0', items: [entry] })
  show(<OperationServices />, 'admin')
  fireEvent.click(await screen.findByRole('button', { name: /^编\s*辑$/ }))
  const drawer = await fillEntry()
  expect(drawer.getByRole('combobox', { name: '服务图标' }).closest('label')?.querySelector('img')?.getAttribute('src')).toBe('/api/v1/service-icons/v1/school.png')
  const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false)
  fireEvent.click(drawer.getByRole('button', { name: /^取\s*消$/ }))
  expect(confirm).toHaveBeenCalledOnce()
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await screen.findByText('服务入口已保存')
  expect(serviceApi.save).toHaveBeenCalledWith(undefined, 'home-shortcuts', expect.any(Object), 'entry')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('keeps failed service saves editable without reporting success', async () => {
  vi.mocked(serviceApi.save).mockRejectedValueOnce(new Error('保存冲突'))
  show(<OperationServices />, 'admin')
  await openNewService()
  fireEvent.click((await fillEntry('保留草稿')).getByRole('button', { name: /^保\s*存$/ }))
  await screen.findByText('保存冲突')
  expect(screen.getByLabelText('入口名称')).toHaveProperty('value', '保留草稿')
  expect(screen.queryByText('服务入口已创建')).toBeNull()
})

it('reports a completed service write separately from a failed list refresh', async () => {
  show(<OperationServices />, 'admin')
  await screen.findByText('校园图书服务')
  await openNewService()
  vi.mocked(serviceApi.list).mockRejectedValue(new Error('列表不可用'))
  fireEvent.click((await fillEntry()).getByRole('button', { name: /^保\s*存$/ }))
  await screen.findByText('服务入口已创建')
  await screen.findByText('操作已完成，列表刷新失败，请刷新查看')
  expect(screen.queryByRole('dialog')).toBeNull()
  vi.mocked(serviceApi.list).mockResolvedValue({ id: 'current', token: '1:0', items: [] })
  fireEvent.click(screen.getByRole('button', { name: /^刷\s*新$/ }))
  expect(serviceApi.save).toHaveBeenCalledTimes(1)
})


it('does not submit service writes twice and ignores completion after closing the editor', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof serviceApi.save>>) => void
  vi.mocked(serviceApi.save).mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  show(<OperationServices />, 'admin')
  await openNewService()
  const drawer = await fillEntry()
  const save = drawer.getByRole('button', { name: /^保\s*存$/ })
  fireEvent.click(save)
  fireEvent.click(save)
  expect(serviceApi.save).toHaveBeenCalledTimes(1)
  vi.spyOn(globalThis, 'confirm').mockReturnValue(true)
  fireEvent.click(drawer.getByRole('button', { name: 'Close' }))
  await act(async () => { resolve({ id: 'late', revision: 1, title: '配置', subtitle: '', badge: '', active: true, featured: true, sort_order: 0, image_ref: { kind: 'builtin', name: 'service' }, action: { kind: 'none' }, school_id: null, note: null, target_version_id: null, versions: [], starts_at: null, ends_at: null }) })
  expect(screen.queryByText('服务入口已创建')).toBeNull()
})


it('selects a built-in icon without offering an image upload', async () => {
  show(<OperationServices />, 'admin')
  await openNewService()
  const drawer = await fillEntry()
  expect(drawer.queryByRole('button', { name: '模拟图片上传' })).toBeNull()
  const picker = drawer.getByRole('combobox', { name: '服务图标' })
  expect(picker.getAttribute('aria-required')).toBe('true')
  expect(picker.closest('label')?.querySelector('img')?.getAttribute('src')).toBe('/api/v1/service-icons/v1/service.png')
  await selectOption(picker, '校园')
  expect(picker.closest('label')?.querySelector('img')?.getAttribute('src')).toBe('/api/v1/service-icons/v1/school.png')
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(serviceApi.save).toHaveBeenCalledWith(undefined, 'home-shortcuts', expect.objectContaining({ image_ref: { kind: 'builtin', name: 'school' } }), undefined))
})

it('saves a pasted short link under the current school without extra fields', async () => {
  show(<OperationServices school="school" />, 'admin')
  await openNewService()
  const drawer = await fillEntry()
  fireEvent.click(drawer.getByRole('radio', { name: '第三方小程序' }))
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  const field = drawer.getByLabelText('微信小程序短链')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(field.getAttribute('aria-describedby')?.split(' ')[0] ?? '')?.textContent).toBe('请粘贴微信小程序短链')
  expect(field).toBe(document.activeElement)
  for (const label of ['小程序 AppID', '目标页面路径', '服务提供方', '适用学校', '选择学校']) expect(drawer.queryByLabelText(label)).toBeNull()
  fireEvent.change(field, { target: { value: 'https://example.com' } })
  expect(drawer.getByText('请粘贴从微信小程序菜单复制的短链')).toBeTruthy()
  expect(serviceApi.save).not.toHaveBeenCalled()
  fireEvent.click(drawer.getByRole('radio', { name: '站内页面' }))
  expect(drawer.queryByLabelText('微信小程序短链')).toBeNull()
  fireEvent.click(drawer.getByRole('radio', { name: '第三方小程序' }))
  expect((drawer.getByLabelText('微信小程序短链') as HTMLInputElement).value).toBe('')
  fireEvent.change(drawer.getByLabelText('微信小程序短链'), { target: { value: '  #小程序://校园图书馆/FixtureToken  ' } })
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(serviceApi.save).toHaveBeenCalledWith('school', 'home-shortcuts', expect.objectContaining({ action: { kind: 'external', config: { action: { kind: 'mini_program', short_link: '#小程序://校园图书馆/FixtureToken' } } } }), undefined))
})

it('shows the selected post label instead of its ID, and searches by content', async () => {
  const listing = await serviceApi.list('school', 'home-shortcuts')
  const entry = { ...listing.items[0], school_id: 'school', action: { kind: 'internal_page' as const, page: 'post' as const, object_id: 'post-one' } }
  vi.mocked(serviceApi.list).mockResolvedValue({ ...listing, items: [entry] })
  let resolveInitial!: (value: Awaited<ReturnType<typeof serviceApi.postOptions>>) => void
  vi.mocked(serviceApi.postOptions).mockReturnValueOnce(new Promise(resolve => { resolveInitial = resolve }))
  const original = { id: 'post-one', title: '', display_label: '周五办理校园卡' }
  const match = { id: 'post-two', title: '校内通知', display_label: '校内通知' }
  vi.mocked(serviceApi.postOptions).mockResolvedValue({ id: 'current', items: [original, match] })
  show(<OperationServices school="school" />, 'admin')
  fireEvent.click(await screen.findByRole('button', { name: /^编\s*辑$/ }))
  const drawer = within(await screen.findByRole('dialog'))
  const picker = drawer.getByRole('combobox', { name: '目标帖子' })
  expect(drawer.getByText('正在加载帖子…')).toBeTruthy()
  expect(drawer.queryByText('post-one')).toBeNull()
  await act(async () => resolveInitial({ id: 'current', items: [original] }))
  expect(drawer.getByText(original.display_label)).toBeTruthy()
  fireEvent.change(picker, { target: { value: '图书馆借阅规则' } })
  await waitFor(() => expect(serviceApi.postOptions).toHaveBeenCalledWith('school', '图书馆借阅规则', 'post-one'))
  await selectOption(picker, match.display_label)
  expect(picker.closest('.ant-select-content')?.getAttribute('title')).toBe(match.display_label)
  fireEvent.click(drawer.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(serviceApi.save).toHaveBeenCalledWith('school', 'home-shortcuts', expect.objectContaining({ action: { kind: 'internal_page', page: 'post', object_id: 'post-two' } }), entry.id))
})

it('changes only the current school visibility of a platform entry', async () => {
  const row = { id: 'platform-entry', title: '平台入口', visible: true, revision: 0, hidden_reason: null, can_change: true }
  vi.mocked(serviceApi.listVisibility)
    .mockResolvedValueOnce({ id: 'current', token: '1:0', items: [row], has_more: false })
    .mockResolvedValue({ id: 'current', token: '1:1', items: [{ ...row, visible: false, revision: 1, hidden_reason: '入口已停用' }], has_more: false })
  vi.mocked(serviceApi.setVisibility).mockResolvedValue({ id: row.id, token: '1:1' })
  show(<OperationServices school="school" />, 'admin')
  fireEvent.click(screen.getByRole('tab', { name: '平台入口显隐' }))
  fireEvent.click(await screen.findByRole('button', { name: '在本校隐藏' }))
  expect(serviceApi.setVisibility).toHaveBeenCalledWith('school', row.id, 0, '1:0', false)
  expect(await screen.findByRole('button', { name: '在本校显示' })).toBeTruthy()
  expect(serviceApi.list).toHaveBeenCalledTimes(1)
  expect(serviceApi.save).not.toHaveBeenCalled()
})

const visiblePlatformEntry = { id: 'platform', title: '平台图书服务', revision: 0, visible: true, hidden_reason: null, can_change: true }
const visibilityResult = { id: 'current', token: '1:0', items: [visiblePlatformEntry], has_more: true }

it('loads only the selected list, preserves independent criteria and resets them on school change', async () => {
  const baseline = await serviceApi.list('school', 'home-shortcuts')
  vi.mocked(serviceApi.list).mockImplementation(async (school) => ({ ...baseline, items: Array.from({ length: 21 }, (_, index) => ({ ...baseline.items[0], id: `entry-${index}`, title: `${school} 入口 ${index}` })) }))
  vi.mocked(serviceApi.listVisibility).mockResolvedValue(visibilityResult)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = (school: string) => <PermissionFixture><QueryClientProvider client={client}><OperationServices school={school} /></QueryClientProvider></PermissionFixture>
  const { rerender } = render(view('school'))
  await screen.findByText('school 入口 0')
  expect(serviceApi.listVisibility).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('textbox', { name: '搜索本校入口' }), { target: { value: '图书' } })
  await waitFor(() => expect(screen.getByRole('button', { name: '下一页' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  await waitFor(() => expect(serviceApi.list).toHaveBeenLastCalledWith('school', 'home-shortcuts', { page: 2, size: 20, search: '图书' }, expect.any(AbortSignal)))

  fireEvent.click(screen.getByRole('tab', { name: '平台入口显隐' }))
  await screen.findByText('平台图书服务')
  expect(screen.getAllByRole('table')).toHaveLength(1)
  expect(screen.queryByRole('button', { name: '新增服务入口' })).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: '搜索平台入口名称' }), { target: { value: '教务' } })
  await waitFor(() => expect(screen.getByRole('button', { name: '下一页' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  await waitFor(() => expect(serviceApi.listVisibility).toHaveBeenLastCalledWith('school', { page: 2, size: 20, search: '教务' }))
  fireEvent.click(screen.getByRole('tab', { name: '本校入口' }))
  expect(screen.getByRole('textbox', { name: '搜索本校入口' })).toHaveProperty('value', '图书')
  expect(within(screen.getByRole('tabpanel', { name: '本校入口' })).getByText('第 2 页')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: '平台入口显隐' }))
  expect(screen.getByRole('textbox', { name: '搜索平台入口名称' })).toHaveProperty('value', '教务')
  expect(within(screen.getByRole('tabpanel', { name: '平台入口显隐' })).getByText('第 2 页')).toBeTruthy()

  rerender(view('another-school'))
  await screen.findByText('another-school 入口 0')
  expect(screen.getByRole('tab', { name: '本校入口' }).getAttribute('aria-selected')).toBe('true')
  expect(screen.getByRole('textbox', { name: '搜索本校入口' })).toHaveProperty('value', '')
  expect(screen.getByText('第 1 页')).toBeTruthy()
  expect(vi.mocked(serviceApi.listVisibility).mock.calls.every(([school]) => school === 'school')).toBe(true)
})

it('moves focus between tabs using the keyboard and activates only on Enter', async () => {
  show(<OperationServices school="school" />, 'admin')
  const owned = screen.getByRole('tab', { name: '本校入口' })
  const visibility = screen.getByRole('tab', { name: '平台入口显隐' })
  act(() => owned.focus())
  fireEvent.keyDown(owned, { code: 'ArrowRight', key: 'ArrowRight' })
  expect(document.activeElement).toBe(visibility)
  expect(serviceApi.listVisibility).not.toHaveBeenCalled()
  fireEvent.keyDown(visibility, { code: 'Enter', key: 'Enter' })
  await screen.findByText('暂无平台入口')
  expect(visibility.getAttribute('aria-selected')).toBe('true')
})

it('returns to the previous page when refreshing an empty last page', async () => {
  const lastEntry = { ...visiblePlatformEntry, id: 'last', title: '末页入口' }
  let lastPage = [lastEntry]
  vi.mocked(serviceApi.listVisibility).mockImplementation(async (_school, filters) => filters?.page === 2
    ? { ...visibilityResult, items: lastPage, has_more: false } : visibilityResult)
  show(<OperationServices school="school" />, 'admin')
  fireEvent.click(screen.getByRole('tab', { name: '平台入口显隐' }))
  await screen.findByText('平台图书服务')
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  await screen.findByText('末页入口')
  lastPage = []
  fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }))
  await screen.findByText('平台图书服务')
  expect(within(screen.getByRole('tabpanel', { name: '平台入口显隐' })).getByText('第 1 页')).toBeTruthy()
})

it.each([undefined, 'school'])('keeps the visibility tab out of scope for %s when unavailable', async (school) => {
  show(<OperationServices school={school} />, school ? 'operator' : 'admin')
  await screen.findByText('校园图书服务')
  expect(screen.queryByRole('tab')).toBeNull()
  expect(screen.getByLabelText(school ? '搜索本校入口' : '搜索平台入口')).toBeTruthy()
  expect(serviceApi.listVisibility).not.toHaveBeenCalled()
})

it('shows visibility states and reasons without allowing read-only accounts to write', async () => {
  vi.mocked(serviceApi.listVisibility).mockResolvedValue({ ...visibilityResult, items: [
    visiblePlatformEntry,
    { ...visiblePlatformEntry, id: 'hidden', title: '学籍查询', visible: false, hidden_reason: '入口已停用' },
    { ...visiblePlatformEntry, id: 'unavailable', title: '就业服务', visible: false, hidden_reason: '平台入口已停用', can_change: false },
  ] })
  render(<PermissionFixture role="operator" grants={['operation.shortcut.preview']}>
    <QueryClientProvider client={new QueryClient()}><OperationServices school="school" /></QueryClientProvider>
  </PermissionFixture>)
  fireEvent.click(screen.getByRole('tab', { name: '平台入口显隐' }))
  await screen.findByText('本校可见')
  expect(screen.getByText('本校已隐藏')).toBeTruthy()
  expect(screen.getByText('不可显示')).toBeTruthy()
  expect(screen.getByText('平台入口已停用')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /在本校/ })).toBeNull()
})

it.each(['conflict', 'refresh'] as const)('blocks another visibility write after %s until a successful refresh', async (failure) => {
  vi.mocked(serviceApi.listVisibility).mockResolvedValueOnce(visibilityResult).mockResolvedValue({ ...visibilityResult, token: '1:1' })
  if (failure === 'conflict') vi.mocked(serviceApi.setVisibility).mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }))
  else vi.mocked(serviceApi.listVisibility).mockRejectedValueOnce(new Error('offline'))
  vi.mocked(serviceApi.setVisibility).mockResolvedValue({ id: 'platform', token: '1:2' })
  show(<OperationServices school="school" />, 'admin')
  fireEvent.click(screen.getByRole('tab', { name: '平台入口显隐' }))
  fireEvent.click(await screen.findByRole('button', { name: '在本校隐藏' }))
  await screen.findByText(failure === 'conflict' ? '记录已变更，请刷新列表后重试' : '本校显示状态已更新，列表刷新失败，请刷新查看')
  const action = screen.getByRole('button', { name: '在本校隐藏' })
  expect(action).toHaveProperty('disabled', true)
  fireEvent.click(action)
  expect(serviceApi.setVisibility).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }))
  await waitFor(() => expect(action).toHaveProperty('disabled', false))
  fireEvent.click(action)
  expect(serviceApi.setVisibility).toHaveBeenLastCalledWith('school', 'platform', 0, '1:1', false)
})
