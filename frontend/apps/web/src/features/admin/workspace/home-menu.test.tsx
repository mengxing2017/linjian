import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HomeMenuImport, HomeMenuSettings, HomeMenuTag } from './api'
import { HomeMenu } from './home-menu'
import { SchoolPermissionsContext } from './permissions-context'

const { api, multipart, notifySuccess } = vi.hoisted(() => ({
  api: { search: vi.fn(), getSettings: vi.fn(), settings: vi.fn(), list: vi.fn(), order: vi.fn(), save: vi.fn(), remove: vi.fn(), commit: vi.fn(), export: vi.fn() },
  multipart: vi.fn(),
  notifySuccess: vi.fn(),
}))
vi.mock('./api', () => ({ browserClient: {}, createHomeMenuClient: () => api, requestMultipart: multipart }))
vi.mock('../../../shared/notify', () => ({ NotifyBridge: () => null, notifySuccess }))

const read = 'school.home_menu.read'
const write = 'school.home_menu.write'
const settingsWrite = 'school.home_menu.settings.update'
const settings: HomeMenuSettings = { latest_label: '最新', latest_visible: true, revision: 4, catalog_revision: 8 }
const tag: HomeMenuTag = {
  id: 'tag-one', name: '校园日常', menu_status: 'shown', enable_status: 'enabled', source_type: 'admin',
  sort_order: 1, revision: 5, created_at: '2026-12-12T00:00:00Z',
}

function setup(effective = [read, write]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = (school: string, permissions = effective) => <QueryClientProvider client={client}>
    <SchoolPermissionsContext.Provider value={{ platform: false, effective: permissions }}>
      <HomeMenu school={school} canEdit={permissions.includes(write)} />
    </SchoolPermissionsContext.Provider>
  </QueryClientProvider>
  const { rerender } = render(view('school-one'))
  return (school: string, permissions?: string[]) => rerender(view(school, permissions))
}

async function openMore(label: string) {
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: label }))
}

function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  api.search.mockResolvedValue({ tags: [tag], page: { has_more: true } })
  api.getSettings.mockResolvedValue(settings)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('applies filter drafts in one request, resets pagination, and exports only applied conditions', async () => {
  setup()
  await screen.findByText(tag.name)
  expect(api.getSettings).not.toHaveBeenCalled()
  const search = screen.getByRole('searchbox', { name: '搜索标签名称' })
  fireEvent.change(search, { target: { value: '校园' } })
  fireEvent.keyDown(search, { key: 'Enter', code: 'Enter' })
  await waitFor(() => expect(api.search).toHaveBeenLastCalledWith('school-one', { page: 1, search: '校园' }))
  const next = screen.getByRole('button', { name: '下一页标签' })
  await waitFor(() => expect(next).toHaveProperty('disabled', false))
  fireEvent.click(next)
  await screen.findByText('第 2 页')
  await waitFor(() => expect(api.search).toHaveBeenCalledTimes(3))

  fireEvent.click(screen.getByRole('button', { name: '筛选' }))
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: '菜单状态筛选' }))
  fireEvent.click(await screen.findByText('显示并作为热门标签'))
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '来源筛选' }))
  const choices = await screen.findAllByText('用户创建')
  fireEvent.click(choices.at(-1)!)
  expect(api.search).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('button', { name: /应用筛选/ }))
  await waitFor(() => expect(api.search).toHaveBeenCalledTimes(4))
  expect(api.search).toHaveBeenLastCalledWith('school-one', { page: 1, search: '校园', menu_status: 'hot', source_type: 'user' })

  fireEvent.change(search, { target: { value: '未提交' } })
  api.export.mockRejectedValueOnce(new Error('导出演示错误'))
  await openMore('导出当前筛选')
  expect(api.export).toHaveBeenCalledWith('school-one', { page: 1, search: '校园', menu_status: 'hot', source_type: 'user' })
  await screen.findByText('导出演示错误')
  fireEvent.click(screen.getByRole('button', { name: '筛选（2 项已应用）' }))
  fireEvent.click(await screen.findByRole('button', { name: /重置筛选/ }))
  await waitFor(() => expect(api.search).toHaveBeenLastCalledWith('school-one', { page: 1, search: '校园' }))
})

it('keeps the settings draft on conflict, reloads explicitly, and saves without refreshing the tag list', async () => {
  setup([read, settingsWrite])
  await screen.findByText(tag.name)
  fireEvent.click(screen.getByRole('button', { name: '默认菜单' }))
  const drawer = within(await screen.findByRole('dialog'))
  const input = await drawer.findByRole('textbox', { name: '最新菜单名称' })
  fireEvent.change(input, { target: { value: '校内动态' } })
  api.settings.mockRejectedValueOnce(Object.assign(new Error('版本冲突'), { status: 409 }))
  const save = drawer.getByRole('button', { name: '保存默认菜单' })
  fireEvent.click(save)
  await drawer.findByText('版本冲突')
  expect(input).toHaveProperty('value', '校内动态')
  expect(save).toHaveProperty('disabled', true)
  api.getSettings.mockResolvedValueOnce({ ...settings, latest_label: '他人修改', revision: 6 })
  fireEvent.click(drawer.getByRole('button', { name: '重新读取设置' }))
  await drawer.findByDisplayValue('他人修改')
  fireEvent.change(input, { target: { value: '校内动态' } })
  fireEvent.click(save)
  await waitFor(() => expect(notifySuccess).toHaveBeenCalledWith('默认菜单已保存'))
  expect(api.settings).toHaveBeenLastCalledWith('school-one', { latest_label: '校内动态', latest_visible: true, revision: 6 })
  expect(api.search).toHaveBeenCalledTimes(1)
})

it('lets read-only users retry loading settings without enabling writes', async () => {
  api.getSettings.mockRejectedValueOnce(new Error('配置暂不可用'))
  setup([read])
  await screen.findByText(tag.name)
  expect(screen.queryByRole('button', { name: '添加标签' })).toBeNull()
  expect(screen.queryByRole('button', { name: `编辑 ${tag.name}` })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '默认菜单' }))
  const drawer = within(await screen.findByRole('dialog'))
  await drawer.findByText('配置暂不可用')
  fireEvent.click(drawer.getByRole('button', { name: '重试读取设置' }))
  expect(await drawer.findByRole('textbox', { name: '最新菜单名称' })).toHaveProperty('disabled', true)
  expect(drawer.queryByRole('button', { name: '保存默认菜单' })).toBeNull()
  expect(api.search).toHaveBeenCalledTimes(1)
})

it('sorts the complete directory using its revision and returns to the previous page', async () => {
  api.list.mockResolvedValue({ tags: [tag, { ...tag, id: 'tag-two', name: '二手交易' }], settings })
  setup([read, 'school.home_menu.reorder'])
  await screen.findByText(tag.name)
  fireEvent.click(screen.getByRole('button', { name: '下一页标签' }))
  await screen.findByText('第 2 页')
  await openMore('排序模式')
  fireEvent.click(await screen.findByRole('button', { name: '上移 二手交易' }))
  fireEvent.click(screen.getByRole('button', { name: '保存排序' }))
  await waitFor(() => expect(notifySuccess).toHaveBeenCalledWith('标签排序已保存'))
  expect(api.order).toHaveBeenCalledWith('school-one', ['tag-two', 'tag-one'], 8)
  expect(api.search).toHaveBeenLastCalledWith('school-one', { page: 2 })
  expect(screen.getByText('第 2 页')).toBeTruthy()
})

it('blocks invalid imports and requires explicit confirmation with the original digest', async () => {
  const preview: HomeMenuImport = {
    id: 'preview', digest: 'original-digest', expires_at: new Date(Date.now() + 60_000).toISOString(), result: null,
    rows: [{ row: 2, name: '周末市集', menu_status: 'shown', enable_status: 'enabled', sort_order: 1 }], errors: [],
  }
  multipart.mockResolvedValueOnce({ ...preview, errors: [{ row: 2, message: '名称重复' }] }).mockResolvedValueOnce(preview)
  setup([read, 'school.home_menu.import'])
  await openMore('导入标签')
  const drawer = within(await screen.findByRole('dialog'))
  const input = drawer.getByLabelText('选择标签导入文件')
  fireEvent.change(input, { target: { files: [new File(['abc'], 'tags.csv')] } })
  await drawer.findByText('第 2 行：名称重复')
  const confirm = drawer.getByRole('button', { name: '确认导入' })
  expect(confirm).toHaveProperty('disabled', true)
  fireEvent.change(input, { target: { files: [new File(['def'], 'tags.csv')] } })
  await waitFor(() => {
    expect(drawer.queryByText('第 2 行：名称重复')).toBeNull()
    expect(confirm).toHaveProperty('disabled', false)
    expect(confirm.classList.contains('ant-btn-loading')).toBe(false)
  })
  expect(api.commit).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  await waitFor(() => expect(api.commit).toHaveBeenCalledWith('school-one', 'preview', 'original-digest'))
})

it('reports a committed tag write separately from a failed list refresh', async () => {
  setup()
  await screen.findByText(tag.name)
  fireEvent.click(screen.getByRole('button', { name: '添加标签' }))
  const drawer = within(await screen.findByRole('dialog'))
  fireEvent.change(drawer.getByRole('textbox', { name: '标签名称' }), { target: { value: '校车' } })
  api.search.mockRejectedValueOnce(new Error('网络中断'))
  fireEvent.click(drawer.getByRole('button', { name: /保\s*存/ }))
  await screen.findByText('标签已保存，但列表刷新失败，请重试加载列表。')
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(notifySuccess).toHaveBeenCalledWith('标签已保存')
  fireEvent.click(screen.getByRole('button', { name: '重试加载列表' }))
  await waitFor(() => expect(api.search).toHaveBeenCalledTimes(3))
  expect(api.save).toHaveBeenCalledTimes(1)
})

it('drops pending write results on school changes and clears an open drawer on permission loss', async () => {
  const saving = deferred<HomeMenuSettings>()
  api.settings.mockReturnValueOnce(saving.promise)
  const changeSchool = setup([read, settingsWrite])
  fireEvent.click(screen.getByRole('button', { name: '默认菜单' }))
  const drawer = within(await screen.findByRole('dialog'))
  await drawer.findByDisplayValue('最新')
  fireEvent.click(drawer.getByRole('button', { name: '保存默认菜单' }))
  changeSchool('school-two')
  await act(async () => { saving.resolve(settings) })
  expect(notifySuccess).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '默认菜单' }))
  await screen.findByRole('dialog')
  expect(api.getSettings).toHaveBeenLastCalledWith('school-two')
  changeSchool('school-two', [read])
  expect(screen.queryByRole('dialog')).toBeNull()
})
