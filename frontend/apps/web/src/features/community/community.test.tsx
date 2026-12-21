import { schoolDefaults } from '../../test/school'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Community from './index'
import { identity, workspace, communityApi, ContentHiddenError } from './api'

const session = vi.hoisted(() => ({ user: { id: 'u', display_name: '用户', bound_school_id: 's' } }))
vi.mock('../school-context/api', async () => ({ schoolsApi: (await import('./api')).workspace }))
vi.mock('../identity', () => ({
  SessionGate: ({ children }: { children: (user: unknown) => ReactNode }) =>
    children(session.user),
  label: (value: unknown) => String(value ?? ''),
}))
vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  identity: { profile: vi.fn() },
  communityApi: { setAudience: vi.fn(), posts: vi.fn(), post: vi.fn(), setContentPreference: vi.fn(), contentPreference: vi.fn(), contentPreferences: vi.fn(), commentThreads: vi.fn(), commentReplies: vi.fn(), commentContext: vi.fn() },
  workspace: {
    schools: vi.fn(),
    directory: vi.fn(),
    bind: vi.fn(),
    list: vi.fn(),
    mutate: vi.fn(),
    upload: vi.fn(),
    getPost: vi.fn(),
    comments: vi.fn(),
  },
}))
beforeEach(() => {
  session.user.bound_school_id = 's'
  vi.mocked(workspace.schools).mockResolvedValue([
    { id: 's', name: '测试学校', ...schoolDefaults, revision: 1, config: {} },
  ])
  vi.mocked(workspace.directory).mockResolvedValue({ items: [] })
  vi.mocked(workspace.bind).mockResolvedValue(null)
  vi.mocked(workspace.list).mockResolvedValue({
    items: [],
    page: { number: 1, size: 20, has_more: false },
  })
  vi.mocked(workspace.mutate).mockResolvedValue({})
  vi.mocked(workspace.upload).mockResolvedValue({ url: '/api/v1/schools/s/media/40000000-0000-0000-0000-000000000001' })
  vi.mocked(workspace.comments).mockResolvedValue({ items: [] })
  vi.mocked(communityApi.posts).mockImplementation(async school => await workspace.list(school, 'posts') as Awaited<ReturnType<typeof communityApi.posts>>)
  vi.mocked(communityApi.post).mockImplementation(async (school, id) => ({ ...await workspace.getPost(school, id), is_top: false, like_count: 0, comment_count: 0, author_name: '同学' }))
  vi.mocked(communityApi.contentPreferences).mockResolvedValue({ items: [], page: undefined })
  vi.mocked(communityApi.commentThreads).mockResolvedValue({ items: [], page: undefined })
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
function show(path = '/community') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/community/:school/posts/:id" element={<Community />} />
          <Route path="/community" element={<Community />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

it('keeps personal navigation without listing disliked content', async () => {
  show()
  await screen.findByRole('button', { name: '个人信息' })
  expect(screen.queryByRole('button', { name: '不喜欢的内容' })).toBeNull()
  expect(screen.queryByRole('region', { name: '不喜欢的内容' })).toBeNull()
  expect(screen.getByRole('button', { name: '我的发布' })).toBeTruthy()
  expect(screen.getByRole('button', { name: /收\s*藏/ })).toBeTruthy()
  expect(communityApi.contentPreferences).not.toHaveBeenCalled()
})

it('falls back to the feed for a removed disliked content link', async () => {
  show('/community?service=preferences')
  await screen.findByRole('button', { name: '个人信息' })
  expect(screen.getByRole('button', { name: /发\s*现/ }).getAttribute('aria-current')).toBe('page')
  expect(screen.getByLabelText('搜索校园内容')).toBeTruthy()
  expect(screen.queryByRole('region', { name: '不喜欢的内容' })).toBeNull()
  expect(communityApi.contentPreferences).not.toHaveBeenCalled()
})

it('filters the real school Select by displayed school name and restores options after clearing', async () => {
  vi.mocked(workspace.schools).mockResolvedValue([
    { id: 's', name: '测试学校', ...schoolDefaults, revision: 1, config: {} },
    { id: 'second', name: '另一学校', ...schoolDefaults, revision: 1, config: {} },
  ])
  show()
  const control = await screen.findByRole('combobox', { name: '学校' })
  fireEvent.mouseDown(control)
  const options = () => [...document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content')].map(node => node.textContent)
  await waitFor(() => expect(options()).toEqual(['测试学校', '另一学校']))
  fireEvent.change(control, { target: { value: '另一' } })
  await waitFor(() => expect(options()).toEqual(['另一学校']))
  fireEvent.change(control, { target: { value: '' } })
  await waitFor(() => expect(options()).toEqual(['测试学校', '另一学校']))
  expect(workspace.directory).not.toHaveBeenCalled()
})

const directorySchools = Array.from({ length: 31 }, (_, index) => ({
  id: `school-${index + 1}`, name: `目录学校${index + 1}`, ...schoolDefaults, revision: 1,
}))
function unbound() {
  session.user.bound_school_id = ''
  vi.mocked(workspace.schools).mockResolvedValue([])
}
it('pages through the server directory and searches beyond the first 30 schools before binding', async () => {
  unbound()
  vi.mocked(workspace.directory).mockImplementation(async (query = {}) => {
    const matches = query.search === '学校31' ? [directorySchools[30]] : directorySchools
    return {
      items: matches.slice(((query.page ?? 1) - 1) * 30, (query.page ?? 1) * 30),
      page: { number: query.page ?? 1, size: 30, has_more: matches.length > (query.page ?? 1) * 30 },
    }
  })
  show()
  await screen.findByRole('button', { name: '目录学校30' })
  expect(screen.queryByRole('button', { name: '目录学校31' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '下一页学校' }))
  await screen.findByRole('button', { name: '目录学校31' })
  expect(workspace.directory).toHaveBeenLastCalledWith({ search: '', page: 2 }, expect.any(AbortSignal))
  expect(screen.getByRole('button', { name: '下一页学校' })).toHaveProperty('disabled', true)
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索绑定学校' }), { target: { value: '  学校31  ' } })
  fireEvent.click(screen.getByRole('button', { name: /^搜\s*索$/ }))
  await waitFor(() => expect(workspace.directory).toHaveBeenLastCalledWith({ search: '学校31', page: 1 }, expect.any(AbortSignal)))
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索绑定学校' }), { target: { value: '目录' } })
  fireEvent.click(screen.getByRole('button', { name: /^搜\s*索$/ }))
  await screen.findByRole('button', { name: '目录学校30' })
  fireEvent.click(screen.getByRole('button', { name: '下一页学校' }))
  await waitFor(() => expect(workspace.directory).toHaveBeenLastCalledWith({ search: '目录', page: 2 }, expect.any(AbortSignal)))
  const target = await screen.findByRole('button', { name: '目录学校31' })
  vi.mocked(workspace.schools).mockResolvedValue([{ ...directorySchools[30], revision: 1, config: {} }])
  fireEvent.click(target)
  await waitFor(() => expect(workspace.bind).toHaveBeenCalledWith('school-31'))
  await screen.findByRole('combobox', { name: '学校' })
  expect(screen.queryByRole('heading', { name: '绑定学校' })).toBeNull()
})

it('shows directory failures separately from empty results and retries with the submitted keyword', async () => {
  unbound()
  vi.mocked(workspace.directory).mockRejectedValueOnce(new Error('目录读取失败'))
  show()
  await screen.findByText('目录读取失败')
  expect(screen.queryByText('暂无可绑定学校')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试学校目录' }))
  await screen.findByText('暂无可绑定学校')
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索绑定学校' }), { target: { value: '不存在' } })
  vi.mocked(workspace.directory).mockRejectedValueOnce(new Error('筛选读取失败'))
  fireEvent.click(screen.getByRole('button', { name: /^搜\s*索$/ }))
  await screen.findByText('筛选读取失败')
  fireEvent.click(screen.getByRole('button', { name: '重试学校目录' }))
  await screen.findByText('未找到匹配的学校')
  expect(workspace.directory).toHaveBeenLastCalledWith({ search: '不存在', page: 1 }, expect.any(AbortSignal))
})

it('rejects a late directory result after a newer search and clears back to the first page', async () => {
  unbound()
  let finish!: (value: Awaited<ReturnType<typeof workspace.directory>>) => void
  vi.mocked(workspace.directory).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  show()
  await screen.findByText('正在加载学校目录…')
  expect(screen.queryByText('暂无可绑定学校')).toBeNull()
  vi.mocked(workspace.directory).mockResolvedValueOnce({ items: [directorySchools[30]], page: { number: 1, size: 30, has_more: false } })
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索绑定学校' }), { target: { value: '新查询' } })
  fireEvent.keyDown(screen.getByRole('searchbox', { name: '搜索绑定学校' }), { key: 'Enter', code: 'Enter', keyCode: 13 })
  await screen.findByRole('button', { name: '目录学校31' })
  await act(async () => finish({ items: [directorySchools[0]], page: { number: 1, size: 30, has_more: false } }))
  expect(screen.queryByRole('button', { name: '目录学校1' })).toBeNull()
  expect(screen.getByRole('button', { name: '目录学校31' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'close-circle' }))
  await waitFor(() => expect(workspace.directory).toHaveBeenLastCalledWith({ search: '', page: 1 }, expect.any(AbortSignal)))
})
it('submits body-only posts without opening the optional title field', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^发\s*布$/ }))
  expect(screen.queryByRole('textbox', { name: '标题（选填）' })).toBeNull()
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '随手写下的想法 👩‍💻' } })
  fireEvent.click(screen.getByRole('button', { name: '提交审核' }))
  await waitFor(() => expect(workspace.mutate).toHaveBeenCalledWith('s', 'posts', {
    audience: 'public', title: '', content: '随手写下的想法 👩‍💻', image_asset_ids: [], tags: [], revision: undefined,
  }, 'POST'))
})

it.each(['feed', 'detail'])('renders body-only posts once with a usable entry in %s', async view => {
  const post = {
    id: 'post', school_id: 's', author_id: 'u', title: '', display_label: '正文内容',
    content: '正文内容', images: [], image_items: [], image_asset_ids: [], tags: [], audit_status: 'approved' as const,
    visibility: 'visible' as const, revision: 1,
    display_published_at: '2026-11-23T00:00:00Z', published_at_text: '2026-11-23 08:00',
  }
  vi.mocked(workspace.getPost).mockResolvedValue(post)
  vi.mocked(workspace.list).mockImplementation(async (_school, resource) => ({ items: resource === 'posts' ? [post] : [] }))
  show(view === 'detail' ? '/community/s/posts/post' : '/community')
  expect(await screen.findAllByText('正文内容')).toHaveLength(1)
  expect(screen.queryByRole('heading', { name: '校园动态' })).toBeNull()
  if (view === 'feed') expect(screen.getByRole('link', { name: '查看全文：正文内容' }).getAttribute('href')).toBe('/community/s/posts/post')
})

it.each(['feed', 'detail'])('shows a cancelled author without enabling a follow request in %s', async view => {
  const post = {
    id: 'post', school_id: 's', author_id: null, author_name: '账号已注销', account_state: 'cancelled' as const,
    title: '', display_label: '图书馆周末开放', content: '图书馆周末开放', images: [], image_items: [], image_asset_ids: [], tags: [],
    audit_status: 'approved' as const, visibility: 'visible' as const, revision: 1, is_top: false, like_count: 0, comment_count: 0,
    display_published_at: '2026-11-23T00:00:00Z', published_at_text: '2026-11-23 08:00',
  }
  vi.mocked(communityApi.post).mockResolvedValue(post)
  vi.mocked(communityApi.posts).mockResolvedValue({ items: [post], page: undefined })
  show(view === 'detail' ? '/community/s/posts/post' : '/community')
  expect(await screen.findByText('账号已注销')).toBeTruthy()
  expect(screen.getByText('图书馆周末开放')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /取消关注作者/ })).toBeNull()
  expect(workspace.mutate).not.toHaveBeenCalled()
})
it.each(['feed', 'following', 'mine', 'detail'])(
  'shows a compact calendar date from the server publication time in %s',
  async (view) => {
    const post = {
      id: 'post',
      school_id: 's',
      author_id: 'u',
      title: '我的帖子', display_label: '我的帖子',
      content: '正文',
      images: [], image_items: [], image_asset_ids: [],
      tags: [],
      audit_status: 'approved' as const,
      visibility: 'visible' as const,
      revision: 1,
      display_published_at: '2026-11-19T17:30:00Z',
      published_at_text: '2026-11-20 01:30',
      created_at: '2026-11-20T02:00:00Z',
    }
    vi.mocked(workspace.getPost).mockResolvedValue(post)
    vi.mocked(workspace.list).mockImplementation(async (_school, resource) => ({
      items: resource === 'posts' ? [post] : resource === 'follows' ? [{ id: 'u' }] : [],
      page: { number: 1, size: 20, has_more: false },
    }))
    show(view === 'detail' ? '/community/s/posts/post' : '/community')
    if (view === 'mine') fireEvent.click(await screen.findByRole('button', { name: '我的发布' }))
    if (view === 'following') fireEvent.click(await screen.findByRole('button', { name: '关注动态' }))
    const published = await screen.findByText(view === 'feed' || view === 'following' ? /^(?:2026-)?11-20 01:30$/ : /^(?:2026-)?11-20$/)
    expect(published.getAttribute('datetime')).toBe(post.display_published_at)
    expect(screen.queryByText('发布时间：')).toBeNull()
    expect(screen.queryByText(post.published_at_text)).toBeNull()
    expect(screen.queryByText(/创建时间/)).toBeNull()
    expect(screen.queryByText(post.created_at)).toBeNull()
  },
)
it('uploads through the contract and submits managed form values with image URLs', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^发\s*布$/ }))
  fireEvent.click(screen.getByRole('button', { name: '添加标题（选填）' }))
  fireEvent.change(screen.getByLabelText('标题（选填）'), { target: { value: '校园通知' } })
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '通知正文' } })
  const tags = screen.getByLabelText('标签')
  fireEvent.change(tags, { target: { value: '校园,通知' } })
  fireEvent.keyDown(tags, { key: 'Enter', code: 'Enter', keyCode: 13 })
  const file = new File(['image'], 'photo.png', { type: 'image/png' })
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } })
  await waitFor(() =>
    expect(workspace.upload).toHaveBeenCalledWith(
      's',
      expect.objectContaining({ name: 'photo.png' }),
    ),
  )
  await screen.findByAltText('上传预览')
  // The preview can render before upload invalidation releases the busy state.
  const submit = await screen.findByRole('button', { name: '提交审核' })
  await waitFor(() => expect(submit).toHaveProperty('disabled', false))
  fireEvent.click(submit)
  await waitFor(() =>
    expect(workspace.mutate).toHaveBeenCalledWith(
      's',
      'posts',
      expect.objectContaining({
        title: '校园通知',
        content: '通知正文',
        tags: ['校园', '通知'],
        image_asset_ids: ['40000000-0000-0000-0000-000000000001'],
      }),
      'POST',
    ),
  )
})
it('validates feedback before sending and preserves an empty optional contact', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^反\s*馈$/ }))
  fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
  await screen.findByText('请填写意见反馈')
  expect(workspace.mutate).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('意见反馈'), { target: { value: '建议内容' } })
  fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
  await waitFor(() =>
    expect(workspace.mutate).toHaveBeenCalledWith('s', 'cases', {
      kind: 'feedback',
      content: '建议内容',
      contact: '',
    }),
  )
  await screen.findByText('反馈已提交')
  expect(screen.queryByLabelText('意见反馈')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '继续反馈' }))
  expect(screen.getByLabelText('意见反馈')).toHaveProperty('value', '')
  expect(workspace.mutate).toHaveBeenCalledTimes(1)
})

it('keeps feedback drafts on failure and offers a return only after submission succeeds', async () => {
  vi.mocked(workspace.mutate).mockRejectedValueOnce(new Error('提交失败'))
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^反\s*馈$/ }))
  fireEvent.change(screen.getByLabelText('意见反馈'), { target: { value: '反馈草稿' } })
  fireEvent.change(screen.getByLabelText('联系方式'), { target: { value: '联系信息' } })
  fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
  await waitFor(() => expect(screen.getAllByText('提交失败').length).toBeGreaterThan(0))
  expect(screen.getByLabelText('意见反馈')).toHaveProperty('value', '反馈草稿')
  expect(screen.getByLabelText('联系方式')).toHaveProperty('value', '联系信息')
  expect(screen.queryByText('反馈已提交')).toBeNull()
  vi.mocked(workspace.mutate).mockResolvedValueOnce({})
  fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
  await screen.findByText('反馈已提交')
  await waitFor(() => expect(screen.getByRole('button', { name: '返回社区' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '返回社区' }))
  expect(screen.queryByText('反馈已提交')).toBeNull()
  expect(screen.getByRole('button', { name: /^发\s*现$/ }).getAttribute('aria-current')).toBe('page')
})

it('keeps feedback completion when refresh fails and retries reads without a second write', async () => {
  const client = show()
  fireEvent.click(await screen.findByRole('button', { name: /^反\s*馈$/ }))
  vi.spyOn(client, 'invalidateQueries').mockRejectedValueOnce(new Error('读取失败'))
  fireEvent.change(screen.getByLabelText('意见反馈'), { target: { value: '已提交的反馈' } })
  fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
  await screen.findByText('反馈已提交')
  await waitFor(() => expect(screen.getAllByText('反馈已提交，列表刷新失败，请刷新查看').length).toBeGreaterThan(0))
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '重试刷新' })).toBeNull())
  expect(workspace.mutate).toHaveBeenCalledTimes(1)
})

it('returns from detail feedback to the current school community list', async () => {
  vi.mocked(workspace.getPost).mockResolvedValue({ is_top: false, id: 'post', school_id: 's', author_id: 'other', title: '详情', display_label: '详情', content: '正文', images: [], image_items: [], image_asset_ids: [], tags: [], audit_status: 'approved', visibility: 'visible', revision: 1, display_published_at: '2026-11-23T00:00:00Z', published_at_text: '2026-11-23 08:00' })
  show('/community/s/posts/post')
  fireEvent.click(await screen.findByRole('button', { name: /^反\s*馈$/ }))
  fireEvent.change(screen.getByLabelText('意见反馈'), { target: { value: '详情反馈' } })
  fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
  await screen.findByText('反馈已提交')
  await waitFor(() => expect(screen.getByRole('button', { name: '返回社区' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '返回社区' }))
  await screen.findByRole('button', { name: '上一页' })
  expect(screen.queryByLabelText('评论内容')).toBeNull()
  expect(screen.queryByText('反馈已提交')).toBeNull()
})

it('confirms nickname writes without leaving the profile page', async () => {
  vi.mocked(identity.profile).mockResolvedValue({} as Awaited<ReturnType<typeof identity.profile>>)
  show()
  fireEvent.click(await screen.findByRole('button', { name: '个人信息' }))
  fireEvent.change(screen.getByLabelText('昵称'), { target: { value: '新昵称' } })
  fireEvent.click(screen.getByRole('button', { name: '更新昵称' }))
  await screen.findByText('昵称已更新')
  expect(identity.profile).toHaveBeenCalledWith('新昵称')
  expect(screen.getByLabelText('昵称')).toHaveProperty('value', '新昵称')
})

it('keeps nickname input and never confirms a rejected save', async () => {
  vi.mocked(identity.profile).mockRejectedValueOnce(new Error('昵称保存失败'))
  show()
  fireEvent.click(await screen.findByRole('button', { name: '个人信息' }))
  fireEvent.change(screen.getByLabelText('昵称'), { target: { value: '保留昵称' } })
  fireEvent.click(screen.getByRole('button', { name: '更新昵称' }))
  await waitFor(() => expect(screen.getAllByText('昵称保存失败').length).toBeGreaterThan(0))
  expect(screen.getByLabelText('昵称')).toHaveProperty('value', '保留昵称')
  expect(screen.queryByText('昵称已更新')).toBeNull()
})

it('keeps nickname write confirmation when session refresh fails and retries only reads', async () => {
  vi.mocked(identity.profile).mockResolvedValue({} as Awaited<ReturnType<typeof identity.profile>>)
  const client = show()
  fireEvent.click(await screen.findByRole('button', { name: '个人信息' }))
  vi.spyOn(client, 'invalidateQueries').mockRejectedValueOnce(new Error('会话读取失败'))
  fireEvent.change(screen.getByLabelText('昵称'), { target: { value: '已保存昵称' } })
  fireEvent.click(screen.getByRole('button', { name: '更新昵称' }))
  await screen.findByText('昵称已更新')
  await waitFor(() => expect(screen.getAllByText('昵称已更新，显示信息刷新失败，请刷新查看').length).toBeGreaterThan(0))
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '重试刷新' })).toBeNull())
  expect(identity.profile).toHaveBeenCalledTimes(1)
})

it('summarizes partial image uploads and retries only the failed image', async () => {
  vi.mocked(workspace.upload).mockResolvedValueOnce({ url: '/first.png' }).mockRejectedValueOnce(new Error('上传失败')).mockResolvedValueOnce({ url: '/retried.png' })
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^发\s*布$/ }))
  const files = ['first.png', 'retry.png'].map(name => new File(['image'], name, { type: 'image/png' }))
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files } })
  await screen.findByText('本次已上传 1 张，失败 1 张，提交帖子后生效')
  await waitFor(() => expect(screen.getByRole('button', { name: '重试此图片' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '重试此图片' }))
  await screen.findByText('本次已上传 1 张，提交帖子后生效')
  expect(screen.getAllByAltText('上传预览')).toHaveLength(2)
  expect(workspace.upload).toHaveBeenCalledTimes(3)
  expect(vi.mocked(workspace.upload).mock.calls[2]?.[1]).toBe(files[1])
  expect(workspace.mutate).not.toHaveBeenCalled()
})

it('rejects oversized post images before transport without losing the editor draft', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^发\s*布$/ }))
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '保留图片草稿' } })
  const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } })
  await screen.findByText('本次已上传 0 张，失败 1 张，请重试失败图片')
  expect(workspace.upload).not.toHaveBeenCalled()
  expect(screen.getByLabelText('正文')).toHaveProperty('value', '保留图片草稿')
  expect(screen.getByText(/自动压缩为不超过 1 MiB/)).toBeTruthy()
})

it('ignores an upload result after leaving the editor', async () => {
  let resolve!: (value: { url: string }) => void
  vi.mocked(workspace.upload).mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  show()
  fireEvent.click(await screen.findByRole('button', { name: /^发\s*布$/ }))
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'late.png', { type: 'image/png' })] } })
  await waitFor(() => expect(workspace.upload).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole('button', { name: /^发\s*现$/ }))
  await act(async () => { resolve({ url: '/late.png' }) })
  fireEvent.click(screen.getByRole('button', { name: /^发\s*布$/ }))
  expect(screen.queryByAltText('上传预览')).toBeNull()
  expect(screen.queryByText('本次已上传 1 张，提交帖子后生效')).toBeNull()
})

it('preserves comment input across service switches and clears it after submission', async () => {
  vi.mocked(workspace.getPost).mockResolvedValue({
    id: 'post',
    display_published_at: '2026-11-10T00:00:00Z',
    published_at_text: '2026-11-10 08:00',
    school_id: 's',
    author_id: 'author',
    title: '帖子标题', display_label: '帖子标题',
    content: '帖子正文',
    images: [], image_items: [], image_asset_ids: [],
    tags: [],
    audit_status: 'approved',
    visibility: 'visible',
    revision: 1,
  })
  show('/community/s/posts/post')
  fireEvent.change(await screen.findByLabelText('评论内容'), { target: { value: '保留的评论' } })
  fireEvent.click(screen.getByRole('button', { name: /^反\s*馈$/ }))
  expect(screen.queryByLabelText('评论内容')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^发\s*现$/ }))
  expect(await screen.findByLabelText('评论内容')).toHaveProperty('value', '保留的评论')
  fireEvent.click(screen.getByRole('button', { name: '提交评论' }))
  await waitFor(() =>
    expect(workspace.mutate).toHaveBeenCalledWith('s', 'posts/post/comments', {
      content: '保留的评论',
    }),
  )
  await waitFor(() => expect(screen.getByLabelText('评论内容')).toHaveProperty('value', ''))
})

it('shows only a blocked detail with a return action, never an unblock action or comments', async () => {
  vi.mocked(communityApi.post).mockRejectedValueOnce(new ContentHiddenError('s', 'post', 'post'))
  vi.mocked(communityApi.setContentPreference).mockResolvedValue(undefined)
  show('/community/s/posts/post')
  await screen.findByText('该帖子已被你屏蔽，无法查看详情')
  expect(screen.queryByRole('textbox', { name: '评论内容' })).toBeNull()
  expect(screen.queryByText('暂无内容')).toBeNull()
  expect(screen.getByRole('button', { name: '返回列表' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '取消屏蔽' })).toBeNull()
  expect(communityApi.setContentPreference).not.toHaveBeenCalled()
  expect(workspace.mutate).not.toHaveBeenCalled()
})


it('shows the moderation placeholder without requesting comments', async () => {
  vi.mocked(communityApi.post).mockRejectedValue(Object.assign(new Error('记录不存在'), { status: 404, code: 'post_admin_hidden' }))
  show('/community/s/posts/post')
  expect(await screen.findByText('该帖子已隐藏')).toBeTruthy()
  expect(screen.queryByText('暂无内容')).toBeNull()
  expect(screen.queryByLabelText('评论内容')).toBeNull()
  expect(communityApi.commentThreads).not.toHaveBeenCalled()
})

it('shows private scope and confirms the author command using the current revision', async () => {
  const post = { is_top: false, id: 'post', school_id: 's', author_id: 'u', author_name: '我', title: '仅作者的帖子', display_label: '仅作者的帖子', content: '私密正文', images: [], image_items: [], image_asset_ids: [], tags: [], audit_status: 'approved' as const, visibility: 'visible' as const, audience: 'author_only' as const, revision: 7, display_published_at: '2026-11-23T00:00:00Z', published_at_text: '2026-11-23 08:00', like_count: 0, comment_count: 0 }
  vi.mocked(communityApi.post).mockResolvedValue(post)
  vi.mocked(communityApi.setAudience).mockResolvedValue({ ...post, audience: 'public', revision: 8 })
  show('/community/s/posts/post')
  expect(await screen.findByText(/仅自己可见 · 其他用户不可见/)).toBeTruthy()
  expect(screen.getByRole('button', { name: '点赞' })).toHaveProperty('disabled', true)
  expect(screen.getByLabelText('评论内容')).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('button', { name: '恢复公开' }))
  expect(await screen.findAllByText('恢复后，帖子仍需符合审核及上架要求。')).not.toHaveLength(0)
  expect(communityApi.setAudience).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /^确\s*认$/ }))
  await waitFor(() => expect(communityApi.setAudience).toHaveBeenCalledExactlyOnceWith('s', 'post', { audience: 'public', revision: 7 }))
})
