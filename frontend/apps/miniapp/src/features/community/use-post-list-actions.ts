import { shallowRef, type ShallowRef } from 'vue'
import { isPublicPost } from './post-status'
import { isPersonallyHidden, type PostListItem as CommunityPost, type communityApi } from './api'
import { setPreference, preferenceChanged } from './content-preferences'
import { isContentHidden } from './api/contract'
import { invalidatePost, mergePostState, postStateVersion, publishPostState } from './post-invalidations'
import { listPostShare, type PostShareEvent } from './sharing'

interface Environment {
  api: Pick<typeof communityApi, 'react' | 'interactionState'> & Partial<Pick<typeof communityApi, 'setContentPreference' | 'contentPreference' | 'post'>>
  posts: ShallowRef<CommunityPost[]>
  scope: () => string
  school: () => string
  visible: () => boolean
  beforePublicAction: () => Promise<boolean>
  failure: (cause: unknown) => string
  readable?: (post: CommunityPost) => boolean
}

export function createPostListActions(env: Environment) {
  const pending = shallowRef<string[]>([])
  const errors = shallowRef<Record<string, string>>({})
  const preferenceRetries = new Map<string, boolean>()
  const unconfirmed = shallowRef<string[]>([])
  let generation = 0
  let preferenceScope = `${env.scope()}:${env.school()}`
  function reset() {
    generation++; pending.value = []
    const scope = `${env.scope()}:${env.school()}`
    if (preferenceScope !== scope) {
      preferenceScope = scope
      errors.value = {}; preferenceRetries.clear(); unconfirmed.value = []
    }
  }
  function applyState(id: string, state: Awaited<ReturnType<typeof env.api.interactionState>>) {
    const readable = env.readable ?? isPublicPost
    env.posts.value = env.posts.value.flatMap(item => {
      const resolved = item.id === id && !isPersonallyHidden(item) ? { ...item, ...state } : item
      return readable(resolved) ? [resolved] : []
    })
  }
  function loaded(ids: string[]) {
    const refreshed = new Set(ids)
    errors.value = Object.fromEntries(Object.entries(errors.value).filter(([id]) => !refreshed.has(id) || pending.value.includes(id) || preferenceRetries.has(id)))
  }
  async function react(post: CommunityPost, kind: 'like' | 'collect') {
    if (isPersonallyHidden(post)) return
    const selected = kind === 'like' ? post.liked : post.collected
    if (!env.visible() || post.school_id !== env.school() || !env.posts.value.includes(post) || post.can_interact !== true || typeof selected !== 'boolean' || pending.value.includes(post.id)) return
    const scope = env.scope(), school = env.school(), turn = generation
    const current = () => turn === generation && scope === env.scope() && school === env.school()
    pending.value = [...pending.value, post.id]
    errors.value = { ...errors.value, [post.id]: '' }
    let committed = false
    try {
      if (kind === 'like' && !selected && !await env.beforePublicAction()) return
      if (!current() || !env.visible()) return
      await env.api.react(school, post.id, kind, !selected)
      if (!current()) return
      committed = true
      invalidatePost(scope, school, post.id)
      const started = postStateVersion()
      const state = mergePostState(scope, await env.api.interactionState(school, post.id), started)
      if (!current()) return
      publishPostState(scope, state)
      applyState(post.id, state)
    } catch (cause) {
      if (!current()) return
      const message = env.failure(cause)
      if (!current()) return
      const unknown = !!cause && typeof cause === 'object' && 'status' in cause && Number(cause.status) === 0
      if (isContentHidden(cause)) {
        preferenceChanged(scope, school, 'post', post.id, true)
        env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        return
      }
      if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 404) {
        invalidatePost(scope, school, post.id)
        env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        return
      }
      errors.value = { ...errors.value, [post.id]: committed ? `操作已完成，状态同步失败：${message}` : unknown ? '操作结果待确认，请重试核对状态' : message }
      env.posts.value = env.posts.value.map(item => item.id === post.id ? { ...item, can_interact: false, can_share: false } : item)
      if (unknown || committed) invalidatePost(scope, school, post.id)
    } finally {
      if (current()) pending.value = pending.value.filter(id => id !== post.id)
    }
  }
  async function more(post: CommunityPost, userId?: string, remove?: (post: CommunityPost) => void) {
    if (isPersonallyHidden(post) || !env.visible() || post.school_id !== env.school() || !env.posts.value.includes(post) || pending.value.includes(post.id)) return
    const scope = env.scope(), school = env.school(), turn = generation, started = postStateVersion()
    const current = () => turn === generation && scope === env.scope() && school === env.school() && env.visible()
    pending.value = [...pending.value, post.id]
    errors.value = { ...errors.value, [post.id]: '' }
    let selected: 'collect' | 'dislike' | 'delete' | undefined
    let updated: CommunityPost | undefined
    try {
      const state = mergePostState(scope, await env.api.interactionState(school, post.id), started)
      if (!current() || !env.posts.value.includes(post)) return
      publishPostState(scope, state)
      applyState(post.id, state)
      updated = env.posts.value.find(item => item.id === post.id)
      if (!updated || isPersonallyHidden(updated)) return
      const choices: { label: string; action: 'collect' | 'dislike' | 'delete' }[] = []
      if (state.can_interact) choices.push({ label: state.collected ? '取消收藏' : '收藏', action: 'collect' })
      if (updated.author_id && updated.author_id !== userId) choices.push({ label: '不感兴趣（屏蔽这条帖子，仅对你生效）', action: 'dislike' })
      if (remove && updated.author_id === userId) choices.push({ label: '删除帖子', action: 'delete' })
      if (!choices.length) return
      try {
        const choice = await uni.showActionSheet({ itemList: choices.map(item => item.label) })
        if (current() && env.posts.value.includes(updated)) selected = choices[choice.tapIndex]?.action
      } catch { /* The action sheet was dismissed. */ }
    } catch (cause) {
      if (current()) errors.value = { ...errors.value, [post.id]: env.failure(cause) }
    } finally { if (current()) pending.value = pending.value.filter(id => id !== post.id) }
    if (selected === 'collect' && updated) await react(updated, 'collect')
    else if (selected === 'dislike' && updated) await preference(updated, true)
    else if (selected === 'delete' && updated) remove?.(updated)
  }
  async function retry(post: CommunityPost) {
    if (preferenceRetries.has(post.id)) return preference(post, preferenceRetries.get(post.id)!)
    if (isPersonallyHidden(post)) return preference(post, false)
    if (!env.visible() || pending.value.includes(post.id) || post.school_id !== env.school() || !env.posts.value.includes(post)) return
    const scope = env.scope(), school = env.school(), turn = generation, started = postStateVersion()
    const current = () => turn === generation && scope === env.scope() && school === env.school()
    pending.value = [...pending.value, post.id]
    try {
      const state = mergePostState(scope, await env.api.interactionState(school, post.id), started)
      if (!current()) return
      publishPostState(scope, state)
      applyState(post.id, state)
      errors.value = { ...errors.value, [post.id]: '' }
    } catch (cause) {
      if (current()) {
        const message = env.failure(cause)
        if (!current()) return
        if (isContentHidden(cause)) {
          preferenceChanged(scope, school, 'post', post.id, true)
          env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        } else if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 404) {
          invalidatePost(scope, school, post.id)
          env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        } else errors.value = { ...errors.value, [post.id]: message }
      }
    } finally { if (current()) pending.value = pending.value.filter(id => id !== post.id) }
  }
  async function preference(post: CommunityPost, disliked: boolean) {
    if (!env.visible() || post.school_id !== env.school() || !env.posts.value.includes(post) || pending.value.includes(post.id) || !env.api.setContentPreference || !env.api.contentPreference) return
    const scope = env.scope(), school = env.school(), turn = generation
    const current = () => turn === generation && scope === env.scope() && school === env.school()
    pending.value = [...pending.value, post.id]
    errors.value = { ...errors.value, [post.id]: '' }
    let committed = false
    try {
      await setPreference({ setContentPreference: env.api.setContentPreference, contentPreference: env.api.contentPreference }, school, 'post', post.id, disliked)
      if (!current()) return
      committed = true
      preferenceRetries.delete(post.id)
      unconfirmed.value = unconfirmed.value.filter(id => id !== post.id)
      if (disliked) {
        preferenceChanged(scope, school, 'post', post.id, true)
        env.posts.value = env.posts.value.filter(item => item.id !== post.id)
      } else {
        if (!env.api.post) throw new Error('请刷新列表核对内容')
        const refreshed = await env.api.post(school, post.id)
        if (!current()) return
        preferenceChanged(scope, school, 'post', post.id, false)
        const readable = env.readable ?? isPublicPost
        env.posts.value = env.posts.value.flatMap(item => item.id !== post.id ? [item] : readable(refreshed) ? [refreshed] : [])
      }
    } catch (cause) {
      if (!current()) return
      const unknown = !committed && !!cause && typeof cause === 'object' && 'status' in cause && Number(cause.status) === 0
      if (unknown) {
        preferenceChanged(scope, school, 'post', post.id, true)
        env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        unconfirmed.value = [...unconfirmed.value.filter(id => id !== post.id), post.id]
      }
      if (cause && typeof cause === 'object' && 'status' in cause && [403, 404].includes(Number(cause.status))) {
        if (committed && !disliked) preferenceChanged(scope, school, 'post', post.id, false)
        env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        return
      }
      preferenceRetries.set(post.id, disliked)
      errors.value = { ...errors.value, [post.id]: committed ? `操作已完成，刷新失败：${env.failure(cause)}` : unknown ? '屏蔽状态待确认，请重试核对状态' : env.failure(cause) }
    } finally { if (current()) pending.value = pending.value.filter(id => id !== post.id) }
  }
  return { pending, errors, unconfirmed, like: (post: CommunityPost) => react(post, 'like'), more, retry, dislike: (post: CommunityPost) => preference(post, true), restore: (post: CommunityPost) => preference(post, false), reset, loaded, share: (event?: PostShareEvent) => listPostShare(event, env.posts.value.filter((item): item is Exclude<CommunityPost, { state: 'personally_hidden' }> => !isPersonallyHidden(item)), env.school(), env.visible()) }
}
