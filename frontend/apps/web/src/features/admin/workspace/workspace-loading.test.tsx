import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Workspace } from './workspace-page'
import { ApiError, identity } from '../../identity/api'

const shellLoaded = vi.hoisted(() => vi.fn())
vi.mock('./workspace-shell', () => {
  shellLoaded()
  return { WorkspaceShell: () => <p>已加载工作台</p> }
})
vi.mock('../../identity/api', async importOriginal => ({
  ...await importOriginal<typeof import('../../identity/api')>(),
  identity: {
    session: vi.fn(),
    adminLoginCaptcha: async () => ({ id: 'challenge', image_data_url: 'data:image/png;base64,cG5n', expires_at: new Date(Date.now() + 120000).toISOString() }),
  },
  subscribeUnauthorized: () => () => {},
}))
afterEach(cleanup)

it('downloads the workspace only after a session is established', async () => {
  vi.mocked(identity.session).mockRejectedValue(new ApiError(401, 'unauthorized', '未登录'))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  try {
    render(<QueryClientProvider client={client}><Workspace /></QueryClientProvider>)
    expect(await screen.findByRole('heading', { name: '登录工作空间' })).toBeTruthy()
    expect(shellLoaded).not.toHaveBeenCalled()

    act(() => client.setQueryData(['session'], { csrf: 'csrf', user: {
      id: 'user', username: 'operator', display_name: '运营', platform_admin: false,
      bound_school_id: null, grants: [],
    } }))
    expect(await screen.findByText('已加载工作台')).toBeTruthy()
    expect(shellLoaded).toHaveBeenCalledTimes(1)
  } finally {
    cleanup()
    client.clear()
  }
})
