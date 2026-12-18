import { isContentHidden, isPostAdminHidden } from '../../../../features/community/api/contract'
import { setPreference, preferenceChanged } from '../../../../features/community/content-preferences'
import { commentExcerpt } from './comment-excerpt'
import { computed, ref, shallowRef, watch } from 'vue'
import { mergePageWindow } from '../../../../shared/page-window'
import { deletionFailure } from '../../../../features/community/content-deletion'
import { createCommentThreads } from './comment-threads'
import { contentPreferenceVersion, isPostHidden, mergePostState, postStateVersion, publishPostState } from '../../../../features/community/post-invalidations'
import { isPersonallyHidden, type communityApi, type CommunityPost, type Comment, type CommentListItem, type PostInteractionState } from '../../../../features/community/api'

type DetailApi = Pick<typeof communityApi, 'post' | 'interactionState' | 'commentThreads' | 'commentReplies' | 'commentContext' | 'react' | 'follow' | 'comment' | 'deleteComment'> & Partial<Pick<typeof communityApi, 'setContentPreference' | 'contentPreference' | 'setCommentLike'>>
interface Environment {
  api: DetailApi
  school: () => string
  id: () => string
  user: () => string | undefined
  key: () => string
  scope?: () => string
  invalidate: (kind?: string) => void
  failure: (error: unknown) => string
  notify: (message: string) => void
  confirm: (message: string) => Promise<boolean>
  confirmCommentDeletion: (reply: boolean) => Promise<boolean>
  beforePublicAction?: () => Promise<boolean>
}
export function createPostDetail(env: Environment) {
  const post = shallowRef<CommunityPost>()
  const interaction = shallowRef<PostInteractionState>()
  const comments = shallowRef<CommentListItem[]>([])
  const content = ref('')
  const parent = shallowRef<{ id: string; authorName: string; excerpt: string; excerptSegments?: unknown }>()
  const error = ref('')
  const personallyHidden = ref(false)
  const hiddenComment = ref('')
  const preferencePending = ref<string[]>([])
  const preferenceUnconfirmed = ref<string[]>([])
  const replyValid = ref(true)
  const commentUnconfirmed = ref(false)
  const commentLikeStates = shallowRef(new Map<string, Pick<Comment, 'liked' | 'like_count'>>())
  const commentLikePending = shallowRef(new Set<string>())
  let draftRevision = 0, displayGeneration = 0
  const stopDraftWatch = watch([content, parent], () => { draftRevision++ }, { flush: 'sync' })
  const loading = ref(false)
  const loadingMore = ref(false)
  const operation = ref('')
  const confirmingDeletion = ref(false)
  const more = ref(false)
  const visible = ref(false)
  const validated = ref(false)
  let generation = 0
  let commentGeneration = 0
  let stateGeneration = 0
  const page = ref(1)
  let writeSequence = 0
  let disposed = false
  let fullLoad: Promise<void> | undefined
  let preferenceRevision = contentPreferenceVersion()
  const busy = computed(() => loading.value || !!operation.value || confirmingDeletion.value)
  const canInteract = computed(() => visible.value && validated.value && !!interaction.value?.can_interact)
  const canShare = computed(() => visible.value && validated.value && !!interaction.value?.can_share)
  const board = createCommentThreads({ api: env.api, school: env.school, post: env.id, key: env.key, allowed: () => visible.value && validated.value && !!post.value && (interaction.value?.audience === 'author_only' || (interaction.value?.audit_status === 'approved' && interaction.value.visibility === 'visible')), failure: env.failure, onHidden: (id, type) => { if (type === 'post') { personallyHidden.value = true; post.value = undefined; interaction.value = undefined; clearComments() } else hiddenComment.value = id } })
  function clearComments() { comments.value = []; board.clear(); more.value = false; commentLikeStates.value = new Map() }
  function token() {
    const turn = generation
    const scope = env.key()
    return () => !disposed && turn === generation && scope === env.key()
  }
  function failure(cause: unknown, prefix = '') {
    const current = token()
    if (isPostAdminHidden(cause)) {
      validated.value = false
      personallyHidden.value = false
      post.value = undefined
      interaction.value = undefined
      parent.value = undefined
      clearComments()
      error.value = '该帖子已隐藏'
      return
    }
    if (isContentHidden(cause)) {
      if (cause.targetType === 'post') { personallyHidden.value = true; post.value = undefined; interaction.value = undefined; clearComments() }
      else hiddenComment.value = cause.targetId
      error.value = ''
      return
    }
    if (!(cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required')) validated.value = false
    if (cause && typeof cause === 'object' && 'status' in cause && [401, 403, 404].includes(Number(cause.status))) { post.value = undefined; interaction.value = undefined; clearComments(); parent.value = undefined }
    const message = env.failure(cause)
    if (current()) error.value = prefix + message
  }
  function applyState(state: PostInteractionState) {
    if (env.scope) publishPostState(env.scope(), state)
    interaction.value = state
    if (post.value) post.value = { ...post.value, audit_status: state.audit_status, visibility: state.visibility, audience: state.audience ?? post.value.audience ?? 'public', like_count: state.like_count, comment_count: state.comment_count }
    if (state.audience !== 'author_only' && (state.audit_status !== 'approved' || state.visibility !== 'visible')) { clearComments() }
    validated.value = true
  }
  async function sync(current: () => boolean, resetComments = false, refreshPost = false) {
    const started = postStateVersion()
    const stateTurn = ++stateGeneration
    const commentsTurn = resetComments ? ++commentGeneration : commentGeneration
    if (resetComments) loadingMore.value = false
    const stateRequest = env.api.interactionState(env.school(), env.id())
    const [itemResult, stateResult] = await Promise.allSettled([
      refreshPost ? env.api.post(env.school(), env.id()) : Promise.resolve(undefined),
      stateRequest,
    ])
    if (!current() || stateTurn !== stateGeneration) return
    if (itemResult.status === 'rejected') throw itemResult.reason
    if (stateResult.status === 'rejected') throw stateResult.reason
    const state = stateResult.value
    let resolved = env.scope ? mergePostState(env.scope(), state, started) : state
    const result = resetComments && (resolved.audience === 'author_only' || (resolved.audit_status === 'approved' && resolved.visibility === 'visible'))
      ? await env.api.commentThreads(env.school(), env.id(), 1) : undefined
    if (!current() || stateTurn !== stateGeneration) return
    if (env.scope) resolved = mergePostState(env.scope(), state, started)
    if (itemResult.value) post.value = itemResult.value
    applyState(resolved)
    if (result && commentsTurn === commentGeneration) {
      comments.value = (resolved.audience === 'author_only' || (resolved.audit_status === 'approved' && resolved.visibility === 'visible')) ? result.items.flatMap(item => item.root ? [item.root] : []) : []
      if ((resolved.audience === 'author_only' || (resolved.audit_status === 'approved' && resolved.visibility === 'visible'))) board.apply(result.items, 0, 1)
      page.value = 1
      more.value = (resolved.audience === 'author_only' || (resolved.audit_status === 'approved' && resolved.visibility === 'visible')) && !!result.page?.has_more
    }
  }
  async function read() {
    const started = postStateVersion()
    if (busy.value || disposed) return
    generation++
    commentLikePending.value = new Set()
    const stateTurn = ++stateGeneration
    const current = token()
    const commentsTurn = ++commentGeneration
    loadingMore.value = false
    loading.value = true
    validated.value = false
    error.value = ''
    try {
      const [itemResult, stateResult] = await Promise.allSettled([
        env.api.post(env.school(), env.id()),
        env.api.interactionState(env.school(), env.id()),
      ])
      if (!current() || stateTurn !== stateGeneration) return
      if (itemResult.status === 'rejected') throw itemResult.reason
      if (stateResult.status === 'rejected') throw stateResult.reason
      const item = itemResult.value
      const state = stateResult.value
      let resolved = env.scope ? mergePostState(env.scope(), state, started) : state
      const result = (resolved.audience === 'author_only' || (resolved.audit_status === 'approved' && resolved.visibility === 'visible'))
        ? await env.api.commentThreads(env.school(), env.id()) : undefined
      if (!current() || stateTurn !== stateGeneration) return
      if (env.scope) resolved = mergePostState(env.scope(), state, started)
      personallyHidden.value = false
      hiddenComment.value = ''
      post.value = item
      if (result && commentsTurn === commentGeneration) {
        commentLikeStates.value = new Map()
        comments.value = result.items.flatMap(item => item.root ? [item.root] : [])
        board.apply(result.items, 0, 1)
        page.value = 1
        more.value = !!result.page?.has_more
      }
      applyState(resolved)
    } catch (cause) {
      if (current()) { post.value = undefined; interaction.value = undefined; clearComments(); failure(cause) }
    } finally {
      if (current()) loading.value = false
    }
  }
  function load(): Promise<void> {
    if (fullLoad) return fullLoad
    const request = read().finally(() => { if (fullLoad === request) fullLoad = undefined })
    fullLoad = request
    return request
  }
  async function resume() {
    if (loading.value || operation.value || disposed) return
    const current = token()
    validated.value = false
    error.value = ''
    const previousTarget = board.target.value
    board.clear()
    if (parent.value) { replyValid.value = false; parent.value = { id: parent.value.id, authorName: '原评论', excerpt: '请重新选择回复对象以核对内容' } }
    const resumeTurn = stateGeneration + 1
    try {
      await sync(current, true, true)
      if (current() && resumeTurn === stateGeneration && previousTarget) await board.locate(previousTarget)
    } catch (cause) {
      if (current() && resumeTurn === stateGeneration) {
        if (cause && typeof cause === 'object' && 'status' in cause && [401, 403, 404].includes(Number(cause.status))) { post.value = undefined; clearComments() }
        failure(cause)
      }
    }
  }
  async function write(kind: string, action: () => Promise<unknown>, after?: (result: unknown) => void, resetComments = false, publicAction = false, valid?: () => boolean) {
    if (busy.value || (kind === 'delete' ? !valid?.() : !canInteract.value)) return
    const current = token()
    const turn = ++writeSequence
    operation.value = kind
    error.value = ''
    let committed = false
    let requested = false
    let committedResult: unknown
    try {
      if (publicAction && env.beforePublicAction && !await env.beforePublicAction()) return
      if (!current() || (publicAction && !canInteract.value) || (valid && !valid())) return
      requested = true
      const result = await action()
      if (!current()) return
      committed = true
      committedResult = result
      env.invalidate(kind)
      after?.(result)
      await sync(current, resetComments)
      return result
    } catch (cause) {
      if (current()) {
        const status = cause && typeof cause === 'object' && 'status' in cause ? Number(cause.status) : undefined
        const failedParent = parent.value
        if (!committed && kind === 'comment' && failedParent && status === 404) validated.value = false
        else failure(cause, committed ? '操作已完成，状态同步失败：' : '')
        if (kind === 'comment' && requested && !committed && (status === 0 || (status !== undefined && status >= 500) || (status === undefined && !(cause && typeof cause === 'object' && 'code' in cause)))) {
          commentUnconfirmed.value = true
          error.value = '发送结果待核对，草稿已保留。请核对评论及待审核内容，不要重复发送。'
        }
        if (!committed && current() && cause && typeof cause === 'object' && 'status' in cause && cause.status === 400) validated.value = !!interaction.value
        if (!committed && current() && cause && typeof cause === 'object' && 'status' in cause && [0, 404, 409].includes(Number(cause.status))) {
          env.invalidate(kind)
          if (kind === 'comment' && failedParent && cause.status === 404) {
            replyValid.value = false
            parent.value = { id: failedParent.id, authorName: '原评论', excerpt: '回复对象已不可用，请重新选择' }
            error.value = '回复对象或帖子已不可用，请刷新核对并重新选择回复对象；草稿已保留'
          }
          try { await sync(current, cause.status === 409 || cause.status === 404) } catch (syncCause) {
            if (current()) {
              validated.value = false
              if (syncCause && typeof syncCause === 'object' && 'status' in syncCause && [401, 403, 404].includes(Number(syncCause.status))) { post.value = undefined; clearComments(); env.failure(syncCause) }
            }
          }
        }
      }
      return committedResult
    } finally {
      if (current() && turn === writeSequence) operation.value = ''
    }
  }
  function react(kind: 'like' | 'collect') {
    const desired = !(kind === 'like' ? interaction.value?.liked : interaction.value?.collected)
    return write('reaction', () => env.api.react(env.school(), env.id(), kind, desired), undefined, false, kind === 'like' && desired)
  }
  function commentWithLike(item: CommentListItem): CommentListItem {
    if (isPersonallyHidden(item)) return item
    const state = commentLikeStates.value.get(item.id)
    return state ? { ...item, ...state } : item
  }
  async function toggleCommentLike(item: Comment) {
    if (!env.api.setCommentLike || !canInteract.value || busy.value || item.can_like === false || commentLikePending.value.has(item.id)) return
    const current = token()
    const school = env.school(), postId = env.id()
    commentLikePending.value = new Set(commentLikePending.value).add(item.id)
    try {
      const stateBefore = commentLikeStates.value.get(item.id) ?? item
      const desired = stateBefore.like_count === undefined || stateBefore.liked !== true
      const state = await env.api.setCommentLike(school, postId, item.id, desired)
      if (current()) commentLikeStates.value = new Map(commentLikeStates.value).set(item.id, { liked: state.liked, like_count: state.like_count })
    } catch (cause) {
      if (current()) env.notify(env.failure(cause) || '评论点赞操作失败，请重试')
    } finally {
      if (current()) commentLikePending.value = new Set([...commentLikePending.value].filter(id => id !== item.id))
    }
  }
  function follow() {
    if (!post.value?.author_id) return Promise.resolve()
    const author = post.value.author_id
    const desired = !interaction.value?.author_followed
    return write('follow', () => env.api.follow(env.school(), author, desired))
  }
  async function comment(onCommitted?: () => void) {
    if (commentUnconfirmed.value) { error.value = '发送结果待核对，请勿重复发送；草稿已保留'; return }
    if (parent.value && !replyValid.value) { error.value = '请重新选择回复对象；草稿已保留'; return }
    if (!content.value.trim()) { error.value = '请填写评论内容'; return }
    if ([...content.value.trim()].length > 2000) { error.value = '评论最多2000字'; return }
    const current = token()
    const draft = content.value
    const reply = parent.value
    const revision = draftRevision, display = displayGeneration
    const result = await write('comment', () => env.api.comment(env.school(), env.id(), draft.trim(), reply?.id), result => {
      if (draftRevision === revision && content.value === draft && parent.value?.id === reply?.id) {
        if (visible.value && display === displayGeneration) { content.value = ''; parent.value = undefined; onCommitted?.() }
        else { commentUnconfirmed.value = true; error.value = '评论已提交，请核对结果，不要重复发送；草稿已保留' }
      }
      if (visible.value) env.notify((result as Comment).audit_status === 'approved' ? '评论发布成功' : '已提交，等待审核')
    }, true, true, () => draftRevision === revision && display === displayGeneration && content.value === draft && parent.value?.id === reply?.id && (!reply || replyValid.value))
    if (result && current() && (result as Comment).id && visible.value) await board.locate((result as Comment).id)
    return current() ? result : undefined
  }
  function canDeleteComment(item: Comment) {
    return visible.value && validated.value && !!post.value && !!env.user() && item.author_id === env.user() &&
      item.school_id === env.school() && item.post_id === env.id() && !item.deleted && item.account_state !== 'cancelled'
  }
  async function removeComment(item: Comment) {
    if (busy.value || !canDeleteComment(item)) return
    const current = token()
    const display = displayGeneration
    confirmingDeletion.value = true
    let confirmed: boolean
    try { confirmed = await env.confirmCommentDeletion(!!item.parent_id) }
    finally { if (current() && display === displayGeneration) confirmingDeletion.value = false }
    const valid = () => current() && display === displayGeneration && canDeleteComment(item)
    if (!confirmed || !valid()) return
    stateGeneration++
    commentGeneration++
    return write('delete', async () => {
      try { return await env.api.deleteComment(env.school(), item) }
      catch (cause) {
        if (!deletionFailure(cause).uncertain || !valid()) throw cause
        try { await env.api.commentContext(env.school(), env.id(), item.id) }
        catch (readCause) {
          if (readCause && typeof readCause === 'object' && 'status' in readCause && readCause.status === 404) {
            throw Object.assign(new Error('目标已不可用，请刷新核对。'), { status: 409 })
          }
          throw Object.assign(new Error('删除结果待确认，请刷新核对。'), { status: 409 })
        }
        throw Object.assign(new Error('评论仍可访问，请核对后重新确认删除。'), { status: 409 })
      }
    }, () => {
      board.remove(item.id)
      comments.value = comments.value.filter(row => row.id !== item.id)
      if (parent.value?.id === item.id) {
        parent.value = { id: item.id, authorName: '原评论', excerpt: '回复对象已删除，请重新选择' }
        replyValid.value = false
      }
    }, true, false, valid)
  }
  async function loadComments(target: number) {
    if (loadingMore.value || busy.value || !validated.value || target < 1) return
    const current = token()
    const turn = commentGeneration
    loadingMore.value = true
    try {
      const result = await env.api.commentThreads(env.school(), env.id(), target)
      if (!current() || turn !== commentGeneration) return
      comments.value = mergePageWindow(comments.value, page.value, result.items.flatMap(item => item.root ? [item.root] : []), target)
      board.apply(result.items, page.value, target)
      page.value = target
      more.value = !!result.page?.has_more
    } catch (cause) { if (current() && turn === commentGeneration) failure(cause) } finally {
      if (current() && turn === commentGeneration) loadingMore.value = false
    }
  }
  function next() {
    return more.value ? loadComments(page.value + 1) : Promise.resolve()
  }
  function reply(item: Comment) {
    if (!busy.value && canInteract.value && item.author_id && item.account_state !== 'cancelled' && item.school_id === env.school() && item.post_id === env.id() && item.audit_status === 'approved' && item.visibility === 'visible' && !item.deleted)
      { parent.value = { id: item.id, authorName: item.author_name, excerpt: commentExcerpt(item.content), excerptSegments: item.quote_segments ?? item.content_segments }; replyValid.value = true }
  }
  function reset() {
    fullLoad = undefined
    generation++
    commentGeneration++
    stateGeneration++
    writeSequence++
    post.value = undefined
    personallyHidden.value = false
    hiddenComment.value = ''
    preferencePending.value = []
    preferenceUnconfirmed.value = []
    commentUnconfirmed.value = false
    replyValid.value = true
    commentLikePending.value = new Set()
    interaction.value = undefined
    clearComments()
    content.value = ''
    parent.value = undefined
    loading.value = false
    loadingMore.value = false
    operation.value = ''
    confirmingDeletion.value = false
    validated.value = false
    more.value = false
    error.value = ''
    page.value = 1
  }
  async function preference(type: 'post' | 'comment', id: string, disliked: boolean) {
    if (!visible.value || !env.api.setContentPreference || !env.api.contentPreference) return
    const pending = `${type}:${id}`
    if (preferencePending.value.includes(pending)) return
    const current = token(), school = env.school()
    preferencePending.value = [...preferencePending.value, pending]
    error.value = ''
    let committed = false
    try {
      await setPreference({ setContentPreference: env.api.setContentPreference, contentPreference: env.api.contentPreference }, school, type, id, disliked)
      if (!current()) return
      committed = true
      preferenceUnconfirmed.value = preferenceUnconfirmed.value.filter(item => item !== pending)
      preferenceChanged(env.scope?.() ?? env.key(), school, type, id, disliked, env.id())
      env.invalidate('preference')
      stateGeneration++; commentGeneration++
      if (type === 'comment' && disliked) {
        board.mask(id)
        comments.value = []
      }
      if (type === 'post' && disliked) {
        personallyHidden.value = true
        post.value = undefined; interaction.value = undefined; validated.value = false; clearComments()
      } else {
        if (parent.value?.id === id && disliked) { replyValid.value = false; parent.value = { id, authorName: '原评论', excerpt: '回复对象已被你屏蔽，请重新选择' } }
        hiddenComment.value = ''
        if (type === 'post') await load()
        else await sync(current, true)
      }
    } catch (cause) {
      if (current()) {
        if (!committed && cause && typeof cause === 'object' && 'status' in cause && cause.status === 0 && disliked) {
          preferenceChanged(env.scope?.() ?? env.key(), school, type, id, true, env.id())
          if (type === 'post') { personallyHidden.value = true; post.value = undefined; interaction.value = undefined; clearComments() }
          else {
            board.mask(id); comments.value = []; replyValid.value = parent.value?.id !== id
            if (parent.value?.id === id) parent.value = { id, authorName: '原评论', excerpt: '屏蔽结果待确认，请重新选择回复对象' }
          }
          preferenceUnconfirmed.value = [...preferenceUnconfirmed.value.filter(item => item !== pending), pending]
          error.value = '屏蔽结果待确认，内容暂不展示，请重试核对'
        } else failure(cause, committed ? disliked ? '屏蔽已生效，评论刷新失败：' : '已取消屏蔽，内容刷新失败：' : '')
      }
    }
    finally { if (current()) preferencePending.value = preferencePending.value.filter(item => item !== pending) }
  }
  return {
    post, interaction, comments, content, parent, error, personallyHidden, hiddenComment, preferencePending, preferenceUnconfirmed, replyValid, commentUnconfirmed, preference, loading, loadingMore, operation, more, busy, canInteract, canShare, page,
    restorePreference: (type: 'post' | 'comment', id: string) => preference(type, id, preferenceUnconfirmed.value.includes(`${type}:${id}`)),
    load, resume, react, follow, comment, canDeleteComment, removeComment, next, loadComments, reply, reset,
    commentWithLike, commentLikePending, toggleCommentLike,
    threads: board.threads, targetComment: board.target, locating: board.locating, locateError: board.locateError,
    loadReplies: board.loadReplies, collapseThread: board.collapse, locateComment: (id: string) => { hiddenComment.value = ''; return board.locate(id) },
    cancelReply: () => { if (!busy.value) { parent.value = undefined; replyValid.value = true } },
    show: () => {
      visible.value = true; validated.value = false
      if (preferenceRevision !== contentPreferenceVersion() || isPostHidden(env.scope?.() ?? env.key(), env.school(), env.id())) {
        preferenceRevision = contentPreferenceVersion()
        generation++; stateGeneration++; commentGeneration++; fullLoad = undefined
        loading.value = false; loadingMore.value = false; operation.value = ''; preferencePending.value = []; commentLikePending.value = new Set()
        personallyHidden.value = isPostHidden(env.scope?.() ?? env.key(), env.school(), env.id())
        post.value = undefined; interaction.value = undefined; clearComments(); parent.value = undefined
      }
    },
    hide: () => { displayGeneration++; confirmingDeletion.value = false; visible.value = false; validated.value = false; board.suspend() },
    dispose: () => { reset(); stopDraftWatch(); disposed = true; visible.value = false },
  }
}
