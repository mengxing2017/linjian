import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { permissionCatalog, rolePermissions } from '../../../test/permissions'
import { schoolDefaults } from '../../../test/school'
import { Members } from './members'

const api = vi.hoisted(() => ({ catalog: vi.fn(), mine: vi.fn(), members: vi.fn(), candidates: vi.fn(), detail: vi.fn(), save: vi.fn(), action: vi.fn(), recommendation: vi.fn() }))
const notifySuccess = vi.hoisted(() => vi.fn())
vi.mock('./api', () => ({ browserClient: {}, createSchoolPermissionsClient: () => api }))
vi.mock('../../../shared/notify', () => ({ NotifyBridge: () => null, notifySuccess }))
const member = { id:'operator', school_id:'school', username:'operator', display_name:'运营', active:true, role:'operator', mode:'school', revision:'1', catalog_version:permissionCatalog.catalog_version, overrides:[], effective_permissions:rolePermissions('operator') }
class ResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', ResizeObserver)
Object.defineProperty(window,'matchMedia',{writable:true,value:()=>({matches:false,addListener:vi.fn(),removeListener:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn()})})
beforeEach(() => {
  vi.resetAllMocks()
  api.catalog.mockResolvedValue({...permissionCatalog,editable:true,uneditable_reason:''})
  api.mine.mockResolvedValue({role:'admin',effective_permissions:rolePermissions('admin')})
  api.members.mockResolvedValue({items:[{...member,platform_admin:false,override_count:0,updated_at:null}],page:{number:1,size:30,has_more:false}})
  api.detail.mockResolvedValue(member)
  api.candidates.mockResolvedValue({items:[]})
})
afterEach(cleanup)
async function open(platform = true, refresh: () => Promise<void> = async () => {}) {
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Members school={{...schoolDefaults,id:'school',name:'测试校',revision:1,config:{}}} platformAdmin={platform} currentUserId="root" refresh={refresh} /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button',{name:'查看 / 配置权限'}))
  const editor = within(await screen.findByRole('region', { name: '权限配置' }))
  await editor.findByRole('region', { name: '权限目录' })
  return editor
}
async function previewAndConfirm(editor: Awaited<ReturnType<typeof open>>, reason: string) {
  const preview = editor.getByRole('button', { name: '保存' })
  expect(preview).toHaveProperty('disabled', false)
  fireEvent.click(preview)
  const dialog = within(await screen.findByRole('dialog', { name: '确认保存' }))
  const confirm = dialog.getByRole('button', { name: '确认保存' })
  expect(confirm).toHaveProperty('disabled', true)
  fireEvent.change(dialog.getByLabelText('变更原因'), { target: { value: reason } })
  const risk = dialog.queryByRole('checkbox', { name: /已核对高风险授权/ })
  if (risk) {
    expect(confirm).toHaveProperty('disabled', true)
    fireEvent.click(risk)
  }
  fireEvent.click(confirm)
}
function search(editor: Awaited<ReturnType<typeof open>>, value: string) {
  fireEvent.change(editor.getByLabelText('搜索权限'), { target: { value } })
}
it('confirms authorization before refreshing and retries only the failed read', async () => {
  const refresh = vi.fn().mockRejectedValueOnce(new Error('列表不可用')).mockResolvedValue(undefined)
  const editor = await open(true, refresh)
  fireEvent.click(editor.getByRole('checkbox', { name: '审核帖子' }))
  await previewAndConfirm(editor, '核验职责')
  await waitFor(() => expect(notifySuccess).toHaveBeenCalledWith('成员授权已更新'))
  await screen.findByText('成员授权已更新，列表刷新失败，请刷新查看')
  expect(api.save.mock.invocationCallOrder[0]).toBeLessThan(notifySuccess.mock.invocationCallOrder[0])
  expect(notifySuccess.mock.invocationCallOrder[0]).toBeLessThan(refresh.mock.invocationCallOrder[0])
  expect(screen.queryByRole('region', { name: '权限配置' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(screen.queryByText('成员授权已更新，列表刷新失败，请刷新查看')).toBeNull())
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(notifySuccess).toHaveBeenCalledTimes(1)
})
it('uses checkboxes without repetitive override labels and validates hidden dependencies', async () => {
  const editor = await open()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByLabelText('搜索后台成员')).toBeNull()
  expect(editor.queryByRole('button', { name: '返回成员列表' })).toBeNull()
  expect(editor.queryByText('单独允许')).toBeNull()
  search(editor, '推荐/重推帖子')
  const recommend = editor.getByRole('checkbox', { name: '推荐/重推帖子' })
  expect(recommend).toHaveProperty('checked', false)
  fireEvent.click(recommend)
  expect(recommend).toHaveProperty('checked', true)
  fireEvent.click(editor.getByRole('button', { name: '恢复推荐/重推帖子角色默认' }))
  expect(recommend).toHaveProperty('checked', false)
  fireEvent.click(recommend)
  search(editor, '')
  fireEvent.click(editor.getByRole('checkbox', { name: '查看帖子' }))
  search(editor, '消息尾部广告')
  expect(editor.getAllByText('角色不适用').length).toBeGreaterThan(0)
  expect(await editor.findByText('权限依赖未满足（不会自动补权）')).toBeTruthy()
  expect(editor.getByRole('button', { name: '保存' })).toHaveProperty('disabled', true)
  expect(api.save).not.toHaveBeenCalled()
})
it('keeps a conflict draft and never retries a versioned save automatically', async () => {
  api.save.mockRejectedValueOnce(Object.assign(new Error('版本冲突'),{status:409})).mockResolvedValue(member)
  const editor = await open()
  search(editor, '推荐/重推帖子')
  fireEvent.click(editor.getByRole('checkbox', { name: '推荐/重推帖子' }))
  await previewAndConfirm(editor, '调整职责')
  await screen.findByText(/草稿已保留/)
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.save).toHaveBeenCalledWith('school','operator',expect.objectContaining({expected_revision:'1',reason:'调整职责',overrides:expect.any(Array)}))
  expect(editor.getByRole('checkbox', { name: '推荐/重推帖子' })).toHaveProperty('checked', true)
  const latestRevision = '9223372036854775806'
  api.detail.mockResolvedValue({...member,revision:latestRevision,overrides:[{permission_key:'content.post.review',effect:'deny'}],effective_permissions:member.effective_permissions.filter(key => key !== 'content.post.review')})
  fireEvent.click(editor.getByRole('button',{name:'读取最新配置'}))
  fireEvent.click(await editor.findByLabelText('重新应用推荐/重推帖子'))
  fireEvent.click(editor.getByRole('button',{name:'重新应用所选改动'}))
  expect(api.save).toHaveBeenCalledTimes(1)
  fireEvent.click(editor.getByRole('button', { name: '保存' }))
  const dialog = within(await screen.findByRole('dialog', { name: '确认保存' }))
  expect(dialog.getByLabelText('变更原因')).toHaveProperty('value', '调整职责')
  fireEvent.click(dialog.getByRole('checkbox', { name: /已核对高风险授权/ }))
  fireEvent.click(dialog.getByRole('button', { name: '确认保存' }))
  await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2))
  expect(api.save).toHaveBeenLastCalledWith('school', 'operator', expect.objectContaining({expected_revision:latestRevision,overrides:expect.arrayContaining([{permission_key:'content.post.review',effect:'deny'},{permission_key:'post.recommend',effect:'allow'}])}))
})
it('explains platform identity instead of allowing ineffective school denials', async () => {
  api.detail.mockResolvedValue({...member,mode:'platform'})
  const editor = await open()
  expect(await editor.findByText('平台身份不受学校单独设置限制')).toBeTruthy()
  expect(editor.queryByLabelText('查看帖子单独禁止')).toBeNull()
  expect(editor.queryByRole('button',{name:'保存'})).toBeNull()
})

it('asks before leaving a draft and restores focus to the member entry', async () => {
  const editor = await open()
  fireEvent.click(editor.getByRole('checkbox', { name: '审核帖子' }))
  fireEvent.click(editor.getByRole('button', { name: '取消' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '不保存并返回' }))
  const entry = await screen.findByRole('button', { name: '查看 / 配置权限' })
  expect(document.activeElement).toBe(entry)
  expect(api.save).not.toHaveBeenCalled()
})

it('cascades to collapsed or filtered descendants, supports leaf exceptions and sends only leaf keys', async () => {
  const editor = await open()
  fireEvent.click(editor.getByRole('button', { name: '收起帖子治理' }))
  fireEvent.click(editor.getByRole('checkbox', { name: '帖子治理' }))
  expect(editor.getByRole('checkbox', { name: '帖子治理' })).toHaveProperty('checked', false)
  fireEvent.click(editor.getByLabelText('仅看高风险'))
  fireEvent.click(editor.getByRole('checkbox', { name: '帖子治理' }))
  const scope = within(await screen.findByRole('dialog', { name: '应用到整个目录？' }))
  expect(scope.getByText(/包含筛选隐藏的 5 项/)).toBeTruthy()
  fireEvent.click(scope.getByRole('button', { name: '应用到草稿' }))
  fireEvent.click(editor.getByLabelText('仅看高风险'))
  fireEvent.click(editor.getByRole('button', { name: '展开帖子治理' }))
  await waitFor(() => expect(editor.getByRole('checkbox', { name: '查看帖子' })).toHaveProperty('checked', true))
  fireEvent.click(editor.getByRole('checkbox', { name: '删除帖子' }))
  expect(editor.getByRole('checkbox', { name: '帖子治理' }).getAttribute('aria-checked')).toBe('mixed')
  expect(api.save).not.toHaveBeenCalled()
  await previewAndConfirm(editor, '调整帖子治理')
  const payload = api.save.mock.calls[0][2]
  expect(payload.overrides).toHaveLength(6)
  expect(payload.overrides).toContainEqual({ permission_key: 'content.post.delete', effect: 'deny' })
  expect(payload.overrides).toContainEqual({ permission_key: 'content.post.review', effect: 'allow' })
  expect(payload.overrides.every((item: { permission_key: string }) => item.permission_key.startsWith('content.post.'))).toBe(true)
})

it('blocks editing against a missing or incompatible tree', async () => {
  api.catalog.mockResolvedValue({ ...permissionCatalog, tree: undefined, editable: true, uneditable_reason: '' })
  const editor = await open()
  expect(await editor.findByText('权限分类目录缺失或无效，暂不可提交')).toBeTruthy()
  expect(editor.getByRole('button', { name: '保存' })).toHaveProperty('disabled', true)
  expect(editor.getByRole('checkbox', { name: '查看帖子' })).toHaveProperty('disabled', true)
  expect(api.save).not.toHaveBeenCalled()
})

it('uses an independent confirmation and reason for management removal', async () => {
  const editor = await open()
  fireEvent.click(editor.getByRole('checkbox', { name: '审核帖子' }))
  const danger = editor.getByText('危险操作').closest('details')!
  danger.open = true
  fireEvent.click(within(danger).getByRole('button', { name: '取消后台职责' }))
  const dialog = within(await screen.findByRole('dialog', { name: '取消后台职责' }))
  expect(dialog.getByText(/此操作不保存当前草稿/)).toBeTruthy()
  fireEvent.change(dialog.getByLabelText('变更原因'), { target: { value: '不再担任运营' } })
  fireEvent.click(dialog.getByRole('button', { name: '确认取消后台职责' }))
  expect(api.action).toHaveBeenCalledWith('school', 'operator', { action: 'remove_management', expected_revision: '1', catalog_version: permissionCatalog.catalog_version, reason: '不再担任运营' })
  expect(api.save).not.toHaveBeenCalled()
})
