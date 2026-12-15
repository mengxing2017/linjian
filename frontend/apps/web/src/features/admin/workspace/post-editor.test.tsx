import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PostEditor } from './post-editor'
import { workspace, type PostManagementView } from './api'

const { loadTags } = vi.hoisted(() => ({ loadTags: vi.fn() }))
vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  createHomeMenuClient: () => ({ public: loadTags }),
  workspace: { upload: vi.fn(), postManagement: { create: vi.fn(), update: vi.fn(), detail: vi.fn() } },
}))
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('keeps the accepted post locked while retrying only a failed list refresh', async () => {
  const { saved, close } = show()
  saved.mockRejectedValueOnce(new Error('列表不可用'))
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '只创建一次' } })
  fireEvent.click(screen.getByRole('button', { name: '保存帖子' }))
  await screen.findByText('帖子已保存，列表刷新失败，请重试刷新')
  expect(screen.getByRole('button', { name: '保存帖子' })).toHaveProperty('disabled', true)
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(workspace.postManagement.create).toHaveBeenCalledTimes(1)
  expect(saved).toHaveBeenCalledTimes(2)
})

function show(id?: string) {
  loadTags.mockResolvedValue({ tags: [{ name: '校园活动' }, { name: '失物招领' }] })
  const saved = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PostEditor school="school" id={id} saved={saved} close={close} />
  </QueryClientProvider>)
  return { saved, close }
}

it('lists and searches school tags when creating a post', async () => {
  show()
  const input = screen.getByRole('combobox', { name: '标签名称' })
  fireEvent.mouseDown(input)
  expect(await screen.findByTitle('校园活动')).toBeTruthy()
  expect(loadTags).toHaveBeenCalledWith('school', expect.any(AbortSignal))
  fireEvent.change(input, { target: { value: '失物' } })
  expect(await screen.findByTitle('失物招领')).toBeTruthy()
  expect(screen.queryByTitle('校园活动')).toBeNull()
  fireEvent.click(screen.getByTitle('失物招领'))
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '测试正文' } })
  fireEvent.click(screen.getByRole('button', { name: '保存帖子' }))
  await waitFor(() => expect(workspace.postManagement.create).toHaveBeenCalledWith('school', expect.objectContaining({ tags: ['失物招领'] })))
})

it('creates a body-only post without expanding the optional title', async () => {
  show()
  expect(screen.queryByRole('textbox', { name: '标题（选填）' })).toBeNull()
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: ' 后台直接表达 ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存帖子' }))
  await waitFor(() => expect(workspace.postManagement.create).toHaveBeenCalledWith('school', {
    title: '', content: '后台直接表达', image_asset_ids: [], tags: [],
  }))
})

it('clears an existing title explicitly while retaining the current revision and body', async () => {
  vi.mocked(workspace.postManagement.detail).mockResolvedValue({
    id: 'post', title: '原标题', display_label: '原标题', content: '原正文', images: [], tags: [], revision: 7,
  } as unknown as PostManagementView)
  show('post')
  expect(await screen.findByRole('textbox', { name: '标题（选填）' })).toHaveProperty('value', '原标题')
  fireEvent.click(screen.getByRole('button', { name: '移除标题' }))
  fireEvent.click(screen.getByRole('button', { name: '保存帖子' }))
  await waitFor(() => expect(workspace.postManagement.update).toHaveBeenCalledWith('school', 'post', {
    title: '', content: '原正文', image_asset_ids: [], tags: [], revision: 7,
  }))
})

it('confirms image upload separately from saving the post', async () => {
  vi.mocked(workspace.upload).mockResolvedValue({ url: '/image.png' })
  show()
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  await screen.findByText('图片已上传，提交帖子后生效')
  expect(workspace.upload).toHaveBeenCalledTimes(1)
  expect(workspace.postManagement.create).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '保存帖子' })).toBeTruthy()
})

it('retains the post editor without reporting success on failed upload', async () => {
  vi.mocked(workspace.upload).mockRejectedValueOnce(new Error('图片上传失败'))
  show()
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '草稿内容' } })
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  await screen.findByText('图片上传失败')
  expect(screen.queryByText('图片已上传，提交帖子后生效')).toBeNull()
  expect(screen.getByLabelText('正文')).toHaveProperty('value', '草稿内容')
})

it('rejects an oversized image locally and preserves the post draft', async () => {
  show()
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '后台图片草稿' } })
  const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } })
  await screen.findByText('图片须为非空文件且不能超过 5 MiB')
  expect(workspace.upload).not.toHaveBeenCalled()
  expect(screen.getByLabelText('正文')).toHaveProperty('value', '后台图片草稿')
})
