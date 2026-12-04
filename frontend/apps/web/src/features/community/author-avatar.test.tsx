import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { AuthorAvatar } from './author-avatar'
import { communityApi } from './api'
import fallback from '../../assets/avatar.png'

vi.mock('./api', () => ({ communityApi: { authorAvatar: vi.fn() } }))
const props = { school: 'school', userId: 'reader', authorId: 'author', source: '/avatar/one', version: 'v1' }
beforeEach(() => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:avatar')
    static revokeObjectURL = vi.fn()
  })
  vi.mocked(communityApi.authorAvatar).mockResolvedValue(new Uint8Array([1]).buffer)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetAllMocks() })

it('shows fixed fallback while loading, merges repeated authors and releases only after the last viewer', async () => {
  let resolve!: (bytes: ArrayBuffer) => void
  vi.mocked(communityApi.authorAvatar).mockImplementation(() => new Promise(done => { resolve = done }))
  const first = render(<AuthorAvatar {...props} />)
  const second = render(<AuthorAvatar {...props} source="/avatar/another-content" size={24} />)
  expect(first.container.querySelector('img')?.getAttribute('src')).toBe(fallback)
  await waitFor(() => expect(communityApi.authorAvatar).toHaveBeenCalledTimes(1))
  const signal = vi.mocked(communityApi.authorAvatar).mock.calls[0][1] as AbortSignal
  first.unmount()
  expect(signal.aborted).toBe(false)
  await act(async () => resolve(new Uint8Array([1]).buffer))
  expect(second.container.querySelector('img')?.getAttribute('src')).toBe('blob:avatar')
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  second.unmount()
  expect(signal.aborted).toBe(true)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar')
})

it('keeps missing and cancelled identities local without requesting an avatar', () => {
  const view = render(<><AuthorAvatar {...props} source={null} /><AuthorAvatar {...props} authorId={null} /></>)
  expect([...view.container.querySelectorAll('img')].map(img => img.getAttribute('src'))).toEqual([fallback, fallback])
  expect(communityApi.authorAvatar).not.toHaveBeenCalled()
  expect(view.container.querySelector('[aria-hidden="true"]')).toBeTruthy()
})

it('falls back after a request failure or image decode error without retry loops', async () => {
  vi.mocked(communityApi.authorAvatar).mockRejectedValueOnce(new Error('404'))
  const view = render(<AuthorAvatar {...props} />)
  await waitFor(() => expect(communityApi.authorAvatar).toHaveBeenCalledTimes(1))
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe(fallback)
  view.rerender(<AuthorAvatar {...props} version="v2" source="/avatar/two" />)
  await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:avatar'))
  fireEvent.error(view.container.querySelector('img')!)
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe(fallback)
  fireEvent.error(view.container.querySelector('img')!)
  expect(communityApi.authorAvatar).toHaveBeenCalledTimes(2)
})

it('drops late replies when scope changes and revokes decoded avatars when their version changes', async () => {
  let resolve!: (bytes: ArrayBuffer) => void
  vi.mocked(communityApi.authorAvatar).mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const view = render(<AuthorAvatar {...props} />)
  await waitFor(() => expect(communityApi.authorAvatar).toHaveBeenCalledTimes(1))
  const oldSignal = vi.mocked(communityApi.authorAvatar).mock.calls[0][1] as AbortSignal
  view.rerender(<AuthorAvatar {...props} school="other-school" userId="other-reader" />)
  expect(oldSignal.aborted).toBe(true)
  await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:avatar'))
  await act(async () => resolve(new Uint8Array([2]).buffer))
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  view.rerender(<AuthorAvatar {...props} school="other-school" userId="other-reader" version="v2" />)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar')
  await waitFor(() => expect(communityApi.authorAvatar).toHaveBeenCalledTimes(3))
})
