import { expect, it, vi } from 'vitest'
const hooks = vi.hoisted(() => ({
  onReady: vi.fn(),
  onShow: vi.fn(),
  onHide: vi.fn(),
  onPullDownRefresh: vi.fn(),
  onReachBottom: vi.fn(),
  onShareAppMessage: vi.fn(),
}))
vi.mock('@dcloudio/uni-app', () => hooks)
import { useScreen } from '../src/app/page-lifecycle'
it('bridges registered page lifecycle events to feature components after refs become ready', async () => {
  const screen = useScreen(true)
  hooks.onShow.mock.calls[0][0]() // first onShow precedes child creation
  const show = vi.fn(),
    hide = vi.fn(),
    loadMore = vi.fn(),
    refresh = vi.fn().mockResolvedValue(undefined)
  const stopPullDownRefresh = vi.fn()
  vi.stubGlobal('uni', { stopPullDownRefresh })
  screen.value = {
    show,
    hide,
    loadMore,
    refresh,
    share: () => ({ title: 'Campus', path: '/pages/index/detail?school=s&id=p' }),
  }
  hooks.onReady.mock.calls[0][0]()
  expect(show).toHaveBeenCalledTimes(1)
  hooks.onShow.mock.calls[0][0]()
  expect(show).toHaveBeenCalledTimes(2)
  hooks.onHide.mock.calls[0][0]()
  expect(hide).toHaveBeenCalledOnce()
  hooks.onReachBottom.mock.calls[0][0]()
  await Promise.resolve()
  expect(loadMore).toHaveBeenCalledOnce()
  hooks.onPullDownRefresh.mock.calls[0][0]()
  await Promise.resolve()
  expect(refresh).toHaveBeenCalledOnce()
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(stopPullDownRefresh).toHaveBeenCalledOnce()
  expect(hooks.onShareAppMessage.mock.calls[0][0]()).toMatchObject({ path: '/pages/index/index' })
  hooks.onShow.mock.calls[0][0]()
  expect(hooks.onShareAppMessage.mock.calls[0][0]()).toEqual({
    title: 'Campus',
    path: '/pages/index/detail?school=s&id=p',
  })
  vi.unstubAllGlobals()
})
it('passes the actual share button target to the visible screen', () => {
  const screen = useScreen(true)
  const share = vi.fn(() => ({ title: 'Post', path: '/pages/index/detail?school=s&id=p' }))
  screen.value = { share }
  const event = { from: 'button', target: { dataset: { postId: 'p', school: 's' } } }
  hooks.onShareAppMessage.mock.calls[0][0](event)
  expect(share).toHaveBeenCalledWith(event)
})
it('does not dispatch again from onReady when onShow already reached the child', () => {
  const screen = useScreen()
  const show = vi.fn()
  screen.value = { show }
  hooks.onShow.mock.calls[0][0]()
  hooks.onReady.mock.calls[0][0]()
  expect(show).toHaveBeenCalledOnce()
})
it('does not display a hidden page when its ref becomes ready late', () => {
  const screen = useScreen()
  const show = vi.fn()
  hooks.onShow.mock.calls[0][0]()
  hooks.onHide.mock.calls[0][0]()
  screen.value = { show }
  hooks.onReady.mock.calls[0][0]()
  expect(show).not.toHaveBeenCalled()
  hooks.onShow.mock.calls[0][0]()
  expect(show).toHaveBeenCalledOnce()
})
