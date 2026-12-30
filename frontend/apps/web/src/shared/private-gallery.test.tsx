import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { PrivateGallery } from './private-gallery'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('loads authenticated thumbnails and requests only the selected original', async () => {
  let sequence = 0
  const revokeObjectURL = vi.fn()
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static createObjectURL = () => `blob:gallery-${sequence++}`
    static revokeObjectURL = revokeObjectURL
  })
  const load = vi.fn().mockResolvedValue(new ArrayBuffer(1))
  const sources = ['first', 'second']
  const mounted = render(<PrivateGallery sources={sources} load={load} />)
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  expect(load.mock.calls.every(call => call[2] === 'feed')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '预览帖子图片 2' }))
  await waitFor(() => expect(load).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(screen.getByAltText('帖子图片原图 2').getAttribute('src')).toBe('blob:gallery-2'))
  expect(load.mock.calls[2][0]).toBe('second')
  expect(load.mock.calls[2][2]).toBeUndefined()
  mounted.unmount()
  expect(revokeObjectURL).toHaveBeenCalledTimes(3)
  expect(load.mock.calls[0][1].aborted).toBe(true)
})

it('opens a compact gallery before the original arrives and cancels on navigation', async () => {
  let sequence = 0
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static createObjectURL = () => `blob:compact-${sequence++}`
    static revokeObjectURL = vi.fn()
  })
  const load = vi.fn().mockResolvedValue(new ArrayBuffer(1))
  const sources = Array.from({ length: 9 }, (_, i) => `source-${i}`)
  const mounted = render(<PrivateGallery sources={sources} load={load} compact label="帖子图集" />)
  await screen.findByAltText('帖子图集')
  expect(load).toHaveBeenCalledTimes(1)
  expect(load.mock.calls[0][2]).toBe('feed')
  expect(within(mounted.container).getAllByRole('img')).toHaveLength(1)
  expect(mounted.container.querySelector('details')).toBeNull()
  const trigger = screen.getByRole('button', { name: '查看帖子图集，共 9 张' })
  load.mockReturnValueOnce(new Promise<ArrayBuffer>(() => {}))
  trigger.focus()
  fireEvent.click(trigger)
  await screen.findByText('1 / 9')
  expect(load).toHaveBeenCalledTimes(2)
  expect(screen.getByAltText('帖子图集原图 1').getAttribute('src')).toBe('blob:compact-0')
  fireEvent.click(screen.getByRole('button', { name: '下一张' }))
  await screen.findByText('2 / 9')
  expect(load.mock.calls.slice(1).map(call => call[0])).toEqual(sources.slice(0, 2))
  expect(load.mock.calls[1][1].aborted).toBe(true)
  expect(within(mounted.container).getAllByRole('img')).toHaveLength(1)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

it('aborts and releases an old school gallery, ignoring late original responses', async () => {
  const revokeObjectURL = vi.fn()
  const OriginalURL = URL
  let sequence = 0
  vi.stubGlobal('URL', class extends OriginalURL {
    static createObjectURL = () => `blob:scope-${sequence++}`
    static revokeObjectURL = revokeObjectURL
  })
  let finish!: (bytes: ArrayBuffer) => void
  const load = vi.fn().mockResolvedValue(new ArrayBuffer(1))
  const mounted = render(<PrivateGallery scope="school-a" sources={['same-source']} load={load} compact />)
  await screen.findByAltText('帖子图片')
  load.mockReturnValueOnce(new Promise<ArrayBuffer>(resolve => { finish = resolve }))
  fireEvent.click(screen.getByRole('button', { name: '查看帖子图片，共 1 张' }))
  const signal = load.mock.calls[1][1] as AbortSignal
  mounted.rerender(<PrivateGallery scope="school-b" sources={['same-source']} load={load} compact />)
  await waitFor(() => expect(load).toHaveBeenCalledTimes(3))
  expect(signal.aborted).toBe(true)
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:scope-0')
  finish(new ArrayBuffer(1))
  await waitFor(() => expect(screen.getByAltText('帖子图片').getAttribute('src')).toBe('blob:scope-1'))
  expect(screen.queryByText('1 / 1')).toBeNull()
  mounted.unmount()
  expect(revokeObjectURL).toHaveBeenCalledTimes(2)
})

it('keeps compact download errors bounded and retries without a full alert', async () => {
  const OriginalURL = URL
  vi.stubGlobal('URL', class extends OriginalURL {
    static createObjectURL = () => 'blob:retry'
    static revokeObjectURL = vi.fn()
  })
  const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(new ArrayBuffer(1))
  render(<PrivateGallery sources={['portrait']} load={load} compact />)
  const retry = await screen.findByRole('button', { name: '重试帖子图片' })
  expect(retry.style.height).toBe('56px')
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(retry)
  await screen.findByAltText('帖子图片')
  expect(screen.getByRole('button', { name: '预览帖子图片' }).style.height).toBe('56px')
  load.mockRejectedValueOnce(new Error('original offline'))
  fireEvent.click(screen.getByRole('button', { name: '查看帖子图片，共 1 张' }))
  fireEvent.click(await screen.findByRole('button', { name: '重试原图' }))
  await screen.findByText('1 / 1')
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('button', { name: '查看帖子图片，共 1 张' })).toBeTruthy()
})
