import { isContentHidden } from '../../../../features/community/api/contract'
import { computed, reactive, ref, shallowRef } from 'vue'
import { mergePageWindow } from '../../../../shared/page-window'
import type { CommentListItem, CommentThread, communityApi } from '../../../../features/community/api'
import { isPersonallyHidden, foldedComment } from '../../../../features/community/api'

interface ReplyPage {
  items: CommentListItem[]
  expanded: boolean
  page: number
  more: boolean
  loading: boolean
  error: string
  sequence: number
  requestedPage: number
}
interface Environment {
  api: Pick<typeof communityApi, 'commentThreads' | 'commentReplies' | 'commentContext'>
  school: () => string
  post: () => string
  key: () => string
  allowed: () => boolean
  failure: (cause: unknown) => string
  onHidden?: (id: string, type: 'post' | 'comment') => void
}

export function createCommentThreads(env: Environment) {
  const roots = shallowRef<CommentThread[]>([])
  const pinned = shallowRef<CommentThread>()
  const replies = reactive<Record<string, ReplyPage>>({})
  const target = ref('')
  const locating = ref(false)
  const locateError = ref('')
  let epoch = 0
  let locationSequence = 0
  const wrappers = new WeakMap<CommentThread, CommentThread & { view: ReplyPage }>()
  const threads = computed(() => {
    const all = pinned.value && !roots.value.some(item => item.id === pinned.value?.id)
      ? [pinned.value, ...roots.value] : roots.value
    return all.map(thread => {
      const cached = wrappers.get(thread)
      const view = replies[thread.id] ?? cached?.view ?? preview(thread)
      if (cached?.view === view) return cached
      const wrapped = { ...thread, view }
      wrappers.set(thread, wrapped)
      return wrapped
    })
  })
  function preview(thread: CommentThread): ReplyPage {
    return { items: thread.replies, expanded: false, page: 0, more: thread.reply_count > thread.replies.length, loading: false, error: '', sequence: 0, requestedPage: 1 }
  }
  function clear() {
    epoch++
    locationSequence++
    roots.value = []
    pinned.value = undefined
    Object.keys(replies).forEach(id => { delete replies[id] })
    target.value = ''
    locating.value = false
    locateError.value = ''
  }
  function suspend() {
    epoch++
    locationSequence++
    locating.value = false
    for (const state of Object.values(replies)) { state.sequence++; state.loading = false }
  }
  function mask(id: string) {
    suspend()
    const item = (value: CommentListItem): CommentListItem => {
      if (value.id === id) return foldedComment(value)
      if (!isPersonallyHidden(value) && value.reply_context?.state === 'available' && value.reply_context.id === id)
        return { ...value, reply_context: { state: 'personally_hidden', id } }
      return value
    }
    const thread = (value: CommentThread): CommentThread => ({ ...value, root: value.root ? item(value.root) : null,
      root_state: value.root?.id === id ? 'personally_hidden' : value.root_state, replies: value.replies.map(item) })
    roots.value = roots.value.map(thread)
    if (pinned.value) pinned.value = thread(pinned.value)
    for (const value of Object.values(replies)) value.items = value.items.map(item)
  }
  function apply(items: CommentThread[], previous: number, page: number) {
    epoch++
    locationSequence++
    locating.value = false
    locateError.value = ''
    roots.value = previous < 1 ? items : mergePageWindow(roots.value, previous, items, page)
    pinned.value = undefined
    const retained = new Set(roots.value.map(item => item.id))
    for (const id of Object.keys(replies)) if (!retained.has(id)) delete replies[id]
    for (const item of roots.value) {
      // Fresh server previews replace stale names and quotes after refresh.
      replies[item.id] = preview(item)
    }
    target.value = ''
  }
  function remove(id: string) {
    suspend()
    const remaining = (items: CommentListItem[]) => items.filter(item => item.id !== id).map(item => {
      if (!isPersonallyHidden(item) && item.reply_context?.state === 'available' && item.reply_context.id === id) {
        return { ...item, reply_context: { state: 'unavailable' as const } }
      }
      return item
    })
    const refresh = (thread: CommentThread): CommentThread => ({
      ...thread,
      root: thread.root?.id === id ? null : thread.root,
      root_state: thread.root?.id === id ? 'unavailable' : thread.root_state,
      replies: remaining(thread.replies),
    })
    const retain = (thread: CommentThread) => thread.id !== id || thread.reply_count > 0 || thread.replies.length > 0 || thread.has_more_replies
    roots.value = roots.value.filter(retain).map(refresh)
    if (pinned.value) pinned.value = retain(pinned.value) ? refresh(pinned.value) : undefined
    for (const state of Object.values(replies)) state.items = remaining(state.items)
    if (target.value === id) target.value = ''
  }
  async function loadReplies(id: string, page = 1) {
    const state = replies[id]
    if (!state || state.loading || !env.allowed() || page < 1) return
    const scope = env.key(), turn = epoch, sequence = ++state.sequence
    state.loading = true
    state.requestedPage = page
    state.error = ''
    state.expanded = true
    const current = () => scope === env.key() && turn === epoch && replies[id] === state && sequence === state.sequence
    try {
      const result = await env.api.commentReplies(env.school(), id, page)
      if (!current()) return
      state.items = state.page < 1 ? result.items : mergePageWindow(state.items, state.page, result.items, page)
      state.page = page
      state.more = !!result.page?.has_more
    } catch (cause) {
      if (current()) {
        const message = env.failure(cause)
        if (current()) state.error = message
      }
    } finally { if (current()) state.loading = false }
  }
  function collapse(id: string) {
    const thread = roots.value.find(item => item.id === id) ?? (pinned.value?.id === id ? pinned.value : undefined)
    if (!thread) return
    if (replies[id]) replies[id].sequence++
    replies[id] = preview(thread)
    target.value = ''
  }
  async function locate(id: string) {
    if (!env.allowed()) return false
    const scope = env.key(), turn = epoch, sequence = ++locationSequence
    locating.value = true
    locateError.value = ''
    target.value = ''
    if (pinned.value && !roots.value.some(item => item.id === pinned.value?.id)) delete replies[pinned.value.id]
    pinned.value = undefined
    const current = () => scope === env.key() && turn === epoch && sequence === locationSequence
    try {
      const context = await env.api.commentContext(env.school(), env.post(), id)
      if (!current()) return false
      const thread: CommentThread = { id: context.root_id, school_id: context.school_id, post_id: context.post_id, root: context.root, root_state: context.root_state, has_more_replies: context.has_more_replies, reply_count: context.reply_count, replies: context.replies.slice(0, 2) }
      if (!roots.value.some(item => item.id === context.root_id)) pinned.value = thread
      else roots.value = roots.value.map(item => item.id === context.root_id ? thread : item)
      replies[thread.id] = { items: context.replies, expanded: true, page: context.page.number, more: context.page.has_more, loading: false, error: '', sequence: (replies[thread.id]?.sequence ?? 0) + 1, requestedPage: context.page.number }
      target.value = context.target_id
      return true
    } catch (cause) {
      if (current()) {
        if (isContentHidden(cause)) { env.onHidden?.(cause.targetId, cause.targetType); locateError.value = '' }
        else { const message = env.failure(cause); if (current()) locateError.value = message }
      }
      return false
    } finally { if (current()) locating.value = false }
  }
  return { threads, roots, target, locating, locateError, apply, clear, suspend, mask, remove, loadReplies, collapse, locate }
}
