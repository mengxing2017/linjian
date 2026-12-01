import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PrivateGallery } from './private-gallery'

afterEach(() => vi.unstubAllGlobals())
it('loads authenticated thumbnails first, opens original groups only on demand and releases URLs', async () => {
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
  await waitFor(() => expect(load).toHaveBeenCalledTimes(4))
  expect(load.mock.calls[2][0]).toBe('second')
  expect(load.mock.calls[2][2]).toBeUndefined()
  mounted.unmount()
  expect(revokeObjectURL).toHaveBeenCalledTimes(4)
  expect(load.mock.calls[0][1].aborted).toBe(true)
})
