import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PostEditor } from './post-editor'
import { workspace, type PostManagementView } from './api'

const { loadTags } = vi.hoisted(() => ({ loadTags: vi.fn() }))
vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  createHomeMenuClient: () => ({ public: loadTags }),
  workspace: { upload: vi.fn(), reviewImage: vi.fn(), postManagement: { create: vi.fn(), update: vi.fn(), detail: vi.fn() } },
}))
Object.defineProperty(URL, 'createObjectURL', { writable: true, value: () => 'blob:post-image' })
Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: () => {} })
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('keeps the accepted post locked while retrying only a failed list refresh', async () => {
  const { saved, close } = show()
  saved.mockRejectedValueOnce(new Error('列表不可用'))
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '只创建一次' } })
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
  await screen.findByText('帖子已保存，列表刷新失败，请重试刷新')
  expect(screen.getByRole('button', { name: /^保\s*存$/ })).toHaveProperty('disabled', true)
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(workspace.postManagement.create).toHaveBeenCalledTimes(1)
  expect(saved).toHaveBeenCalledTimes(2)
})

function show(id?: string) {
  loadTags.mockResolvedValue({ tags: [{ name: '校园活动' }, { name: '失物招领' }] })
  vi.mocked(workspace.reviewImage).mockResolvedValue(new ArrayBuffer(1))
  const saved = vi.fn().mockResolvedValue(undefined)
  const close = vi.fn()
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PostEditor school="school" id={id} saved={saved} close={close} />
  </QueryClientProvider>)
  return { saved, close }
}

it('places cancel and save in the drawer footer and protects an edited draft', async () => {
  const { close } = show()
  const save = screen.getByRole('button', { name: /^保\s*存$/ })
  expect(save.closest('.ant-drawer-footer')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '未保存的正文' } })
  fireEvent.click(screen.getByRole('button', { name: /^取\s*消$/ }))
  expect((await screen.findAllByText('有未保存的修改')).length).toBeGreaterThan(0)
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }))
})

it('reorders uploaded images and submits the main image first', async () => {
  vi.mocked(workspace.upload)
    .mockResolvedValueOnce({ url: '/api/v1/schools/school/media/00000000-0000-4000-8000-000000000001' })
    .mockResolvedValueOnce({ url: '/api/v1/schools/school/media/00000000-0000-4000-8000-000000000002' })
  show()
  const upload = () => fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  upload()
  await screen.findByRole('button', { name: '移除图片 1' })
  upload()
  const makeMain = await screen.findByRole('button', { name: '将图片 2 设为主图' })
  await waitFor(() => expect(makeMain).not.toHaveProperty('disabled', true))
  fireEvent.click(makeMain)
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '正文' } })
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(workspace.postManagement.create).toHaveBeenCalledWith('school', expect.objectContaining({
    image_asset_ids: ['00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'],
  })))
})

it('warns before closing a draft changed only by an uploaded image', async () => {
  vi.mocked(workspace.upload).mockResolvedValue({ url: '/api/v1/schools/school/media/00000000-0000-4000-8000-000000000001' })
  const { close } = show()
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  await screen.findByRole('button', { name: '移除图片 1' })
  await waitFor(() => expect(screen.getByRole('button', { name: '移除图片 1' })).not.toHaveProperty('disabled', true))
  fireEvent.click(document.querySelector<HTMLButtonElement>('.ant-drawer-close')!)
  expect((await screen.findAllByText('有未保存的修改')).length).toBeGreaterThan(0)
  expect(close).not.toHaveBeenCalled()
})

it('retries an image that could not be read', async () => {
  vi.mocked(workspace.upload).mockResolvedValue({ url: '/api/v1/schools/school/media/00000000-0000-4000-8000-000000000001' })
  show()
  vi.mocked(workspace.reviewImage).mockRejectedValueOnce(new Error('读取失败'))
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  fireEvent.click(await screen.findByRole('button', { name: '重试图片 1' }))
  expect(await screen.findByRole('button', { name: '查看图片 1' })).toBeTruthy()
})

it('limits existing images to nine and keeps the remaining order after removing the main image', async () => {
  const sources = Array.from({ length: 9 }, (_, index) => `/api/v1/schools/school/media/00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`)
  vi.mocked(workspace.postManagement.detail).mockResolvedValue({ id: 'post', title: '', content: '正文', images: sources, tags: [], revision: 4 } as unknown as PostManagementView)
  show('post')
  expect(await screen.findByText('已达到 9 张图片上限。')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '上传图片' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '移除图片 1' }))
  expect(await screen.findByRole('button', { name: '上传图片' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(workspace.postManagement.update).toHaveBeenCalledWith('school', 'post', expect.objectContaining({
    image_asset_ids: sources.slice(1).map(source => source.split('/').at(-1)),
  })))
})

it('prevents saving while an image is uploading', async () => {
  let resolveUpload!: (value: { url: string }) => void
  vi.mocked(workspace.upload).mockReturnValue(new Promise(resolve => { resolveUpload = resolve }))
  show()
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  await waitFor(() => expect(screen.getByRole('button', { name: /^保\s*存$/ })).toHaveProperty('disabled', true))
  resolveUpload({ url: '/api/v1/schools/school/media/00000000-0000-4000-8000-000000000001' })
  await waitFor(() => expect(screen.getByRole('button', { name: /^保\s*存$/ })).not.toHaveProperty('disabled', true))
})

it('does not carry an unfinished upload into another school', async () => {
  let resolveUpload!: (value: { url: string }) => void
  vi.mocked(workspace.upload).mockReturnValue(new Promise(resolve => { resolveUpload = resolve }))
  loadTags.mockResolvedValue({ tags: [] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const close = vi.fn(), saved = vi.fn().mockResolvedValue(undefined)
  const view = render(<QueryClientProvider client={client}><PostEditor school="school" close={close} saved={saved} /></QueryClientProvider>)
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } })
  await waitFor(() => expect(workspace.upload).toHaveBeenCalledTimes(1))
  view.rerender(<QueryClientProvider client={client}><PostEditor school="other" close={close} saved={saved} /></QueryClientProvider>)
  resolveUpload({ url: '/api/v1/schools/school/media/00000000-0000-4000-8000-000000000001' })
  await waitFor(() => expect(screen.getByRole('button', { name: '上传图片' })).not.toHaveProperty('disabled', true))
  expect(screen.queryByRole('button', { name: '移除图片 1' })).toBeNull()
})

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
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(workspace.postManagement.create).toHaveBeenCalledWith('school', expect.objectContaining({ tags: ['失物招领'] })))
})

it('creates a body-only post without expanding the optional title', async () => {
  show()
  expect(screen.queryByRole('textbox', { name: '标题（选填）' })).toBeNull()
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: ' 后台直接表达 ' } })
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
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
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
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
  expect(screen.getByRole('button', { name: /^保\s*存$/ })).toBeTruthy()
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
