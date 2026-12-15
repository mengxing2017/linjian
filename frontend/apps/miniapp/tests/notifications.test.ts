import { expect, it, vi } from 'vitest'
import { createNotificationList, formatNotificationTime, notificationForeground, notificationTabs } from '../src/features/community/notification-list'
import type { Notification } from '../src/features/community/api'
import { invalidatePreference } from '../src/features/community/post-invalidations'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const item = (id = 'one', kind = 'comment'): Notification => ({ id, kind, object_id: 'post', created_at: '2026-11-24T02:30:00Z', read_at: null })
const result = (items = [item()], has_more = false) => ({ items, page: { has_more } })
function setup() {
  let scope: { key: string; school: string } | undefined = { key: 'account:school', school: 'school' }
  const options = {
    scope: () => scope,
    read: vi.fn().mockResolvedValue(result()),
    markRead: vi.fn().mockResolvedValue(null),
    markAllRead: vi.fn().mockResolvedValue(null),
    remove: vi.fn().mockResolvedValue(null),
    refreshSummary: vi.fn().mockResolvedValue(undefined),
    invalidateSummary: vi.fn().mockResolvedValue(undefined),
    failure: vi.fn((error: unknown) => error instanceof Error ? error.message : '失败'),
    now: () => new Date('2026-11-24T03:00:00Z'),
  }
  return { board: createNotificationList(options), options, changeScope: (next: typeof scope) => { scope = next } }
}

it('removes the notification from all cached tabs and restarts pagination and summary', async () => {
  const { board, options } = setup()
  options.read.mockResolvedValue(result([item()], true))
  await board.show()
  await board.select('comment')
  const append = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(append.promise).mockResolvedValueOnce(result([item('next')]))
  const pagination = board.loadMore()
  const write = deferred<null>()
  options.remove.mockReturnValueOnce(write.promise)
  const removal = board.remove('one')
  await board.remove('one')
  await board.read(item())
  await board.readAll()
  expect(options.remove).toHaveBeenCalledExactlyOnceWith('school', 'one')
  expect(options.markRead).not.toHaveBeenCalled()
  expect(options.markAllRead).not.toHaveBeenCalled()
  write.resolve(null)
  await removal
  append.resolve(result([item(), item('stale')]))
  await pagination
  expect(board.state.categories.all.items).toEqual([])
  expect(board.current.value.items).toEqual([item('next')])
  expect(options.read).toHaveBeenLastCalledWith('school', 1, { kind: 'comment' })
  expect(options.invalidateSummary).toHaveBeenCalledOnce()
})

it('keeps confirmed failures visible and refreshes after an ambiguous deletion', async () => {
  const { board, options } = setup()
  await board.show()
  options.remove.mockRejectedValueOnce(Object.assign(new Error('拒绝'), { status: 403 }))
  await board.remove('one')
  expect(board.current.value.items).toEqual([item()])
  expect(board.state.deleteError).toContain('请重试')
  expect(options.read).toHaveBeenCalledOnce()
  options.remove.mockRejectedValueOnce(new Error('timeout'))
  options.read.mockResolvedValueOnce(result([]))
  await board.remove('one')
  expect(board.current.value.items).toEqual([])
  expect(options.invalidateSummary).toHaveBeenCalledOnce()
})

it('ignores a deletion completion from a previous account', async () => {
  const { board, options, changeScope } = setup()
  await board.show()
  const write = deferred<null>()
  options.remove.mockReturnValueOnce(write.promise)
  const removal = board.remove('one')
  changeScope({ key: 'other-account', school: 'school' })
  await board.show()
  write.resolve(null)
  await removal
  expect(board.current.value.items).toEqual([item()])
  expect(options.invalidateSummary).not.toHaveBeenCalled()
})

it('applies a restored category before issuing the first request on show', async () => {
  const { board, options } = setup()
  await board.show(false, 'system')
  expect(board.state.activeTab).toBe('system')
  expect(options.read).toHaveBeenCalledExactlyOnceWith('school', 1, { category: 'system' })
  board.hide()
  await board.show(false, 'comment')
  expect(options.read).toHaveBeenCalledTimes(2)
  expect(options.read).toHaveBeenLastCalledWith('school', 1, { kind: 'comment' })
  board.dispose()
})

it('discards cached notifications before returning after a content preference change, even offline', async () => {
  const { board, options } = setup()
  await board.show()
  await board.select('comment')
  expect(board.current.value.items).toHaveLength(1)
  board.hide()
  invalidatePreference()
  const pending = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(pending.promise)
  const showing = board.show()
  expect(board.state.activeTab).toBe('comment')
  expect(board.current.value.items).toEqual([])
  expect(board.state.categories.all.items).toEqual([])
  pending.reject(new Error('离线'))
  await showing
  expect(board.current.value.items).toEqual([])
  board.dispose()
})

it('rejects a late notification response captured before a dislike', async () => {
  const { board, options } = setup()
  const pending = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(pending.promise)
  const showing = board.show()
  invalidatePreference()
  pending.resolve(result([item('previously-visible')]))
  await showing
  expect(board.current.value.items).toEqual([])
  board.dispose()
})

it('bulk reads all categories once and reloads server state without clearing newly arrived unread messages', async () => {
  const { board, options } = setup()
  await board.show()
  await board.select('comment')
  const write = deferred<null>()
  options.markAllRead.mockReturnValueOnce(write.promise)
  const bulk = board.readAll()
  expect(board.state.markingAll).toBe(true)
  await board.readAll()
  await board.read(item())
  await board.loadMore()
  expect(options.markAllRead).toHaveBeenCalledExactlyOnceWith('school')
  expect(options.markRead).not.toHaveBeenCalled()
  expect(board.current.value.items[0].read_at).toBeNull()
  options.read.mockResolvedValueOnce(result([item('new-arrival')]))
  write.resolve(null)
  await bulk
  expect(board.state.markingAll).toBe(false)
  expect(board.current.value.items.map(row => row.id)).toEqual(['new-arrival'])
  expect(board.current.value.items[0].read_at).toBeNull()
  expect(options.invalidateSummary).toHaveBeenCalledOnce()
  expect(board.state.categories.all.stale).toBe(true)
  await board.select('all')
  expect(options.read).toHaveBeenLastCalledWith('school', 1, {})
})

it('discards list responses started before bulk writes and loads the category selected during the write', async () => {
  const { board, options } = setup()
  const old = deferred<ReturnType<typeof result>>(), write = deferred<null>()
  options.read.mockReturnValueOnce(old.promise)
  const loading = board.show()
  options.markAllRead.mockReturnValueOnce(write.promise)
  const bulk = board.readAll()
  await board.select('system')
  expect(options.read).toHaveBeenCalledOnce()
  write.resolve(null)
  await bulk
  old.resolve(result([item('old-response')]))
  await loading
  expect(board.state.categories.all.items).toEqual([])
  expect(options.read).toHaveBeenLastCalledWith('school', 1, { category: 'system' })
  expect(board.current.value.items[0].id).toBe('one')
})

it('does not overlap bulk writes with existing single-item writes', async () => {
  const { board, options } = setup()
  await board.show()
  const write = deferred<null>()
  options.markRead.mockReturnValueOnce(write.promise)
  const single = board.read(item())
  await board.readAll()
  expect(options.markAllRead).not.toHaveBeenCalled()
  write.resolve(null)
  await single
})

it('separates confirmed writes from refresh failures and never retries ambiguous writes', async () => {
  const { board, options } = setup()
  await board.show()
  options.invalidateSummary.mockRejectedValueOnce(new Error('summary offline'))
  options.read.mockRejectedValueOnce(new Error('list offline'))
  await board.readAll()
  expect(board.state.markAllError).toBe('')
  expect(board.state.markAllNotice).toContain('已标记，状态更新失败')
  expect(board.current.value.items[0].read_at).toBeNull()
  expect(board.state.markingAll).toBe(false)
  options.markAllRead.mockRejectedValueOnce(new Error('timeout'))
  await board.readAll()
  expect(options.markAllRead).toHaveBeenCalledTimes(2)
  expect(board.state.markAllError).toContain('操作结果暂未确认')
  expect(board.state.markAllNotice).toBe('')
  options.markAllRead.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }))
  await board.readAll()
  expect(board.state.markAllError).toBe('标记已读失败：forbidden')
})

it('does not refresh or report stale bulk results after identity changes', async () => {
  const { board, options, changeScope } = setup()
  await board.show()
  const write = deferred<null>()
  options.markAllRead.mockReturnValueOnce(write.promise)
  const bulk = board.readAll()
  changeScope({ key: 'another-account', school: '' })
  board.reset()
  write.resolve(null)
  await bulk
  expect(board.state.markingAll).toBe(false)
  expect(board.state.markAllNotice).toBe('')
  expect(options.invalidateSummary).not.toHaveBeenCalled()
  expect(board.current.value.items).toEqual([])
})

it('keeps hidden bulk completion quiet and revalidates when shown again', async () => {
  const { board, options } = setup()
  await board.show()
  const write = deferred<null>()
  options.markAllRead.mockReturnValueOnce(write.promise)
  const bulk = board.readAll()
  board.hide()
  write.resolve(null)
  await bulk
  expect(board.state.markAllNotice).toBe('')
  expect(board.state.markingAll).toBe(false)
  expect(board.current.value.stale).toBe(true)
  expect(options.read).toHaveBeenCalledOnce()
  await board.show()
  expect(options.read).toHaveBeenCalledTimes(2)
})

it.each(['show', 'refresh'] as const)('finishes %s and keeps messages usable while the badge request is hung', async method => {
  const { board, options } = setup()
  const pending = deferred<void>()
  options.refreshSummary.mockReturnValueOnce(pending.promise)
  await board[method]()
  expect(board.current.value.items.map(row => row.id)).toEqual(['one'])
  expect(board.current.value.loading).toBe(false)
  await board.select('comment')
  expect(board.state.activeTab).toBe('comment')
  pending.reject(new Error('未读数量更新超时'))
  await Promise.resolve(); await Promise.resolve()
  expect(board.state.summaryError).toContain('超时')
  expect(board.current.value.items).toHaveLength(1)
  board.dispose()
})

it('keeps at most three pages per category and permits returning to an earlier group', async () => {
  const { board, options } = setup()
  options.read.mockImplementation(async (_school, page) => result([item(`page-${page}`)], true))
  await board.show()
  await board.loadMore()
  await board.loadMore()
  expect(board.current.value.items).toHaveLength(3)
  await board.loadMore()
  expect(board.current.value.items.map(item => item.id)).toEqual(['page-4'])
  await board.loadPage(1)
  expect(board.current.value.items.map(item => item.id)).toEqual(['page-1'])
  await board.select('comment')
  expect(options.read).toHaveBeenLastCalledWith('school', 1, { kind: 'comment' })
  await board.select('all')
  expect(board.current.value.page).toBe(1)
})

it('loads only all on entry, uses explicit kinds and caches completed categories', async () => {
  const { board, options } = setup()
  expect(notificationTabs.map(tab => tab.label)).toEqual(['全部', '评论', '点赞', '关注', '系统'])
  await board.show()
  expect(options.read).toHaveBeenCalledExactlyOnceWith('school', 1, {})
  for (const kind of ['comment', 'like', 'follow', 'system'] as const) {
    await board.select(kind)
    expect(options.read).toHaveBeenLastCalledWith('school', 1, kind === 'system' ? { category: 'system' } : { kind })
  }
  await board.select('all')
  await board.select('all')
  expect(options.read).toHaveBeenCalledTimes(5)
  expect(options.markRead).not.toHaveBeenCalled()
})

it('does not let busy or out-of-order responses swallow the final selection', async () => {
  const { board, options } = setup()
  const old = deferred<ReturnType<typeof result>>(), comment = deferred<ReturnType<typeof result>>(), last = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(comment.promise).mockReturnValueOnce(last.promise)
  const first = board.show(), second = board.select('comment'), third = board.select('all')
  comment.resolve(result([item('comment')]))
  old.reject(new Error('old forbidden'))
  await Promise.all([first, second])
  expect(board.current.value.loading).toBe(true)
  expect(options.failure).not.toHaveBeenCalled()
  last.resolve(result([item('latest')]))
  await third
  expect(board.state.activeTab).toBe('all')
  expect(board.current.value.items.map(row => row.id)).toEqual(['latest'])
})

it('deduplicates pagination, retries the failed page and stops at the end', async () => {
  const { board, options } = setup()
  options.read.mockResolvedValueOnce(result([item('one')], true))
  await board.show()
  const pending = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(pending.promise)
  const append = board.loadMore()
  await board.loadMore()
  expect(options.read).toHaveBeenCalledTimes(2)
  pending.reject(new Error('offline'))
  await append
  expect(board.current.value.page).toBe(1)
  expect(board.current.value.items).toHaveLength(1)
  expect(board.current.value.appendError).toBe('offline')
  options.read.mockResolvedValueOnce(result([item('one'), item('two')]))
  await board.loadMore()
  expect(options.read).toHaveBeenLastCalledWith('school', 2, {})
  expect(board.current.value.items.map(row => row.id)).toEqual(['one', 'two'])
  await board.loadMore()
  expect(options.read).toHaveBeenCalledTimes(3)
})

it('refresh invalidates old appends and lazy-invalidates other categories', async () => {
  const { board, options } = setup()
  await board.show()
  await board.select('comment')
  options.read.mockResolvedValueOnce(result([item('old')], true))
  await board.select('like')
  const pending = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(pending.promise)
  const append = board.loadMore()
  options.read.mockResolvedValueOnce(result([item('fresh')]))
  await board.refresh()
  pending.resolve(result([item('stale')]))
  await append
  expect(board.current.value.items.map(row => row.id)).toEqual(['fresh'])
  expect(board.current.value.page).toBe(1)
  expect(options.refreshSummary).toHaveBeenLastCalledWith(true)
  const before = options.read.mock.calls.length
  await board.select('comment')
  expect(options.read).toHaveBeenCalledTimes(before + 1)
})

it('retains same-category data on failed refresh but prevents stale pagination', async () => {
  const { board, options } = setup()
  options.read.mockResolvedValueOnce(result([item()], true))
  await board.show()
  options.read.mockRejectedValueOnce(new Error('refresh failed'))
  await board.refresh()
  expect(board.current.value.items).toHaveLength(1)
  expect(board.current.value.error).toBe('refresh failed')
  await board.loadMore()
  expect(options.read).toHaveBeenCalledTimes(2)
  await board.retry()
  expect(board.current.value.error).toBe('')
})

it('confirms reads across caches and never restores unread from an older list response', async () => {
  const { board, options } = setup()
  await board.show()
  await board.select('comment')
  const pending = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(pending.promise)
  const refresh = board.refresh()
  const write = deferred<null>()
  options.markRead.mockReturnValueOnce(write.promise)
  const read = board.read(item())
  await board.read(item())
  expect(options.markRead).toHaveBeenCalledOnce()
  expect(board.current.value.items[0].read_at).toBeNull()
  write.resolve(null)
  await read
  pending.resolve(result())
  await refresh
  expect(board.current.value.items[0].read_at).toBe('2026-11-24T03:00:00.000Z')
  expect(board.state.categories.all.items[0].read_at).toBeTruthy()
  expect(options.invalidateSummary).toHaveBeenCalledOnce()
  await board.read(item())
  expect(options.markRead).toHaveBeenCalledOnce()
})

it('distinguishes a failed write from a failed summary without undoing a confirmed read', async () => {
  const { board, options } = setup()
  await board.show()
  options.markRead.mockRejectedValueOnce(new Error('write failed'))
  await board.read(item())
  expect(board.state.readError).toBe('write failed')
  expect(board.current.value.items[0].read_at).toBeNull()
  expect(options.invalidateSummary).not.toHaveBeenCalled()
  options.invalidateSummary.mockRejectedValueOnce(new Error('summary failed'))
  await board.read(item())
  expect(board.state.readError).toBe('')
  expect(board.state.summaryError).toBe('summary failed')
  expect(board.current.value.items[0].read_at).toBeTruthy()
})

it('invalidates hidden responses and revalidates on return regardless of unread count', async () => {
  const { board, options } = setup()
  const pending = deferred<ReturnType<typeof result>>()
  options.read.mockReturnValueOnce(pending.promise)
  const show = board.show()
  board.hide()
  pending.reject(new Error('hidden error'))
  await show
  expect(options.failure).not.toHaveBeenCalled()
  expect(board.current.value.loading).toBe(false)
  await board.show()
  expect(options.read).toHaveBeenCalledTimes(2)
  await board.refresh()
  expect(options.read).toHaveBeenCalledTimes(3)
})

it('clears scope state and ignores old writes, reads and errors after account changes or disposal', async () => {
  const { board, options, changeScope } = setup()
  await board.show()
  const write = deferred<null>(), query = deferred<ReturnType<typeof result>>()
  options.markRead.mockReturnValueOnce(write.promise)
  options.read.mockReturnValueOnce(query.promise)
  const read = board.read(item()), select = board.select('comment')
  changeScope({ key: 'another-account:school', school: 'school' })
  board.reset()
  write.resolve(null)
  query.reject(new Error('old forbidden'))
  await Promise.all([read, select])
  expect(board.state.activeTab).toBe('all')
  expect(board.current.value.items).toEqual([])
  expect(options.invalidateSummary).not.toHaveBeenCalled()
  expect(options.failure).not.toHaveBeenCalled()
  board.dispose()
  await board.show()
  await board.select('like')
  await board.refresh()
  expect(options.read).toHaveBeenCalledTimes(2)
})

it('does not submit stale error text when error handling invalidates the scope', async () => {
  const { board, options, changeScope } = setup()
  options.failure.mockImplementation(() => { changeScope(undefined); board.reset(); return 'forbidden' })
  options.read.mockRejectedValueOnce(new Error('forbidden'))
  await board.show()
  expect(board.current.value.error).toBe('')
  expect(board.current.value.items).toEqual([])
})

it('keeps first-page errors separate from empty results and retries the active category', async () => {
  const { board, options } = setup()
  await board.show()
  options.read.mockRejectedValueOnce(new Error('category unavailable'))
  await board.select('comment')
  expect(board.current.value.loaded).toBe(false)
  expect(board.current.value.items).toEqual([])
  expect(board.current.value.error).toBe('category unavailable')
  expect(board.state.categories.all.items).toHaveLength(1)
  options.read.mockResolvedValueOnce(result([]))
  await board.retry()
  expect(options.read).toHaveBeenLastCalledWith('school', 1, { kind: 'comment' })
  expect(board.current.value.loaded).toBe(true)
  expect(board.current.value.error).toBe('')
})

it('drops pending summary errors after scope loss and does not load without a school', async () => {
  const { board, options, changeScope } = setup()
  const summary = deferred<void>()
  options.refreshSummary.mockReturnValueOnce(summary.promise)
  const show = board.show()
  changeScope(undefined)
  board.reset()
  summary.reject(new Error('old summary failure'))
  await show
  expect(options.failure).not.toHaveBeenCalled()
  expect(board.state.summaryError).toBe('')
  await board.show()
  await board.refresh()
  expect(options.read).toHaveBeenCalledOnce()
})

it('keeps empty categories distinct and formats local dates and readable theme foregrounds', async () => {
  const { board, options } = setup()
  options.read.mockResolvedValue(result([]))
  await board.show()
  await board.select('system')
  expect(board.current.value.loaded).toBe(true)
  expect(board.current.value.error).toBe('')
  expect(notificationTabs.find(tab => tab.id === board.state.activeTab)?.empty).toBe('暂无系统消息')
  const now = new Date(2026, 10, 24, 12)
  expect(formatNotificationTime(new Date(2026, 10, 24, 9, 5).toISOString(), now)).toBe('09:05')
  expect(formatNotificationTime(new Date(2026, 10, 23, 9, 5).toISOString(), now)).toBe('11月23日 09:05')
  expect(formatNotificationTime(new Date(2025, 10, 23, 9, 5).toISOString(), now)).toBe('2025年11月23日 09:05')
  expect(formatNotificationTime('invalid', now)).toBe('时间未知')
  expect(notificationForeground('#FFFFFF', '#FFFFFF')).toBe('#000000')
  expect(notificationForeground('#000000', '#000000')).toBe('#FFFFFF')
  expect(notificationForeground('#FFFFFF', '#222222')).toBe('#222222')
})
