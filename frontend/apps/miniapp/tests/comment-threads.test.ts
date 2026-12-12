import { expect, it, vi } from 'vitest'
import { createCommentThreads } from '../src/pages/index/features/community/comment-threads'
import type { Comment, CommentThread } from '../src/features/community/api'

const school = 'school', post = 'post'
function comment(id: string, parent_id: string | null = null): Comment {
  return { id, school_id: school, post_id: post, author_id: 'user', author_name: '同名用户', content: id, created_at: '', audit_status: 'approved', visibility: 'visible', deleted: false, parent_id, revision: 1 }
}
function thread(id = 'root'): CommentThread {
  return { id, school_id: school, post_id: post, root: comment(id), reply_count: 65, replies: [comment('preview-1', id), comment('preview-2', id)] }
}
function setup() {
  let key = 'account:school:post'
  const api = {
    commentThreads: vi.fn(),
    commentReplies: vi.fn().mockImplementation(async (_school: string, root: string, page: number) => ({ items: [comment(`reply-${page}`, root)], page: { number: page, size: 30, has_more: page < 3 } })),
    commentContext: vi.fn().mockImplementation(async (_school: string, _post: string, target: string) => ({ id: target, school_id: school, post_id: post, root_id: 'late-root', target_id: target, root: null, replies: [comment(target, 'hidden-parent')], reply_count: 90, page: { number: 3, size: 30, has_more: false } })),
  }
  const board = createCommentThreads({ api, school: () => school, post: () => post, key: () => key, allowed: () => true, failure: cause => (cause as Error).message })
  board.apply([thread()], 0, 1)
  return { board, api, change: () => { key = 'new-account'; board.clear() } }
}

it('uses independent reply pages, preserves previews on folding and retries the failed page', async () => {
  const { board, api } = setup()
  expect(board.threads.value[0]?.view.items.map(item => item.id)).toEqual(['preview-1', 'preview-2'])
  await board.loadReplies('root')
  expect(board.threads.value[0]?.view.items.map(item => item.id)).toEqual(['reply-1'])
  api.commentReplies.mockRejectedValueOnce(new Error('断网'))
  await board.loadReplies('root', 2)
  expect(board.threads.value[0]?.view.requestedPage).toBe(2)
  expect(board.threads.value[0]?.view.page).toBe(1)
  expect(board.threads.value[0]?.view.error).toBe('断网')
  await board.loadReplies('root', 2)
  expect(board.threads.value[0]?.view.items.map(item => item.id)).toEqual(['reply-1', 'reply-2'])
  board.collapse('root')
  expect(board.threads.value[0]?.view.expanded).toBe(false)
  expect(board.threads.value[0]?.view.items.map(item => item.id)).toEqual(['preview-1', 'preview-2'])
})

it('locates a distant reply with one bounded context request without scanning root pages', async () => {
  const { board, api } = setup()
  expect(await board.locate('reply-89')).toBe(true)
  expect(api.commentContext).toHaveBeenCalledExactlyOnceWith(school, post, 'reply-89')
  expect(api.commentThreads).not.toHaveBeenCalled()
  expect(api.commentReplies).not.toHaveBeenCalled()
  expect(board.threads.value.map(item => item.id)).toEqual(['late-root', 'root'])
  expect(board.threads.value[0]?.root).toBeNull()
  expect(board.threads.value[0]?.view.page).toBe(3)
  expect(board.target.value).toBe('reply-89')
  expect(board.roots.value.map(item => item.id)).toEqual(['root'])
})

it('does not restore scoped replies after refresh, folding, or account change', async () => {
  const { board, api, change } = setup()
  let resolve!: (value: { items: Comment[]; page: { number: number; size: number; has_more: boolean } }) => void
  api.commentReplies.mockReturnValueOnce(new Promise(done => { resolve = done }))
  const loading = board.loadReplies('root')
  board.collapse('root')
  resolve({ items: [comment('old-user-reply')], page: { number: 1, size: 30, has_more: false } })
  await loading
  expect(board.threads.value[0]?.view.items[0]?.id).toBe('preview-1')
  let contextResolve!: (value: Awaited<ReturnType<typeof api.commentContext>>) => void
  api.commentContext.mockReturnValueOnce(new Promise(done => { contextResolve = done }))
  const locating = board.locate('old-target')
  change()
  contextResolve({ id: 'old-target', school_id: school, post_id: post, root_id: 'root', target_id: 'old-target', root: comment('root'), reply_count: 1, replies: [comment('old-target')], page: { number: 1, size: 30, has_more: false } })
  await locating
  expect(board.threads.value).toEqual([])
  expect(board.target.value).toBe('')
  expect(board.locating.value).toBe(false)
})

it('drops stale quoted previews on refresh and bounds memory to root page windows', async () => {
  const { board } = setup()
  await board.locate('target')
  board.apply([{ ...thread(), replies: [comment('fresh-quote')] }], 0, 1)
  expect(board.threads.value.map(item => item.id)).toEqual(['root'])
  expect(board.threads.value[0]?.view.items[0]?.id).toBe('fresh-quote')
  board.apply([thread('page-2')], 1, 2)
  board.apply([thread('page-3')], 2, 3)
  expect(board.threads.value).toHaveLength(3)
  board.apply([thread('page-4')], 3, 4)
  expect(board.threads.value.map(item => item.id)).toEqual(['page-4'])
})

it('invalidates hidden-page reply requests while allowing a fresh retry on return', async () => {
  const { board, api } = setup()
  let resolve!: (value: { items: Comment[]; page: { number: number; size: number; has_more: boolean } }) => void
  api.commentReplies.mockReturnValueOnce(new Promise(done => { resolve = done }))
  const loading = board.loadReplies('root')
  board.suspend()
  resolve({ items: [comment('hidden-result')], page: { number: 1, size: 30, has_more: false } })
  await loading
  expect(board.threads.value[0]?.view.loading).toBe(false)
  expect(board.threads.value[0]?.view.items[0]?.id).toBe('preview-1')
  await board.loadReplies('root')
  expect(board.threads.value[0]?.view.items[0]?.id).toBe('reply-1')
})

it('preserves unrelated thread wrapper identity when a reply branch is replaced', () => {
  const { board } = setup()
  board.apply([thread('one'), thread('two')], 0, 1)
  const first = board.threads.value
  board.collapse('one')
  const next = board.threads.value
  expect(next[0]).not.toBe(first[0])
  expect(next[1]).toBe(first[1])
})
