import { shallowRef, type ShallowRef } from 'vue'
import type { CommunityPost, communityApi } from './api'
import { invalidatePost, mergePostState, postStateVersion, publishPostState } from './post-invalidations'
import { listPostShare, type PostShareEvent } from './sharing'

interface Environment {
  api: Pick<typeof communityApi, 'react' | 'interactionState'>
  posts: ShallowRef<CommunityPost[]>
  scope: () => string
  school: () => string
  visible: () => boolean
  beforePublicAction: () => Promise<boolean>
  failure: (cause: unknown) => string
}

export function createPostListActions(env: Environment) {
  const pending = shallowRef<string[]>([])
  const errors = shallowRef<Record<string, string>>({})
  let generation = 0
  function reset() { generation++; pending.value = []; errors.value = {} }
  function loaded(ids: string[]) {
    const refreshed = new Set(ids)
    errors.value = Object.fromEntries(Object.entries(errors.value).filter(([id]) => !refreshed.has(id) || pending.value.includes(id)))
  }
  async function like(post: CommunityPost) {
    if (!env.visible() || post.school_id !== env.school() || !env.posts.value.includes(post) || post.can_interact !== true || typeof post.liked !== 'boolean' || pending.value.includes(post.id)) return
    const scope = env.scope(), school = env.school(), turn = generation
    const current = () => turn === generation && scope === env.scope() && school === env.school()
    pending.value = [...pending.value, post.id]
    errors.value = { ...errors.value, [post.id]: '' }
    let committed = false
    try {
      if (!post.liked && !await env.beforePublicAction()) return
      if (!current() || !env.visible()) return
      await env.api.react(school, post.id, 'like', !post.liked)
      if (!current()) return
      committed = true
      invalidatePost(scope, school, post.id)
      const started = postStateVersion()
      const state = mergePostState(scope, await env.api.interactionState(school, post.id), started)
      if (!current()) return
      publishPostState(scope, state)
      env.posts.value = env.posts.value.map(item => item.id === post.id ? { ...item, ...state } : item)
    } catch (cause) {
      if (!current()) return
      const message = env.failure(cause)
      if (!current()) return
      const unknown = !!cause && typeof cause === 'object' && 'status' in cause && Number(cause.status) === 0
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
  async function retry(post: CommunityPost) {
    if (!env.visible() || pending.value.includes(post.id) || post.school_id !== env.school() || !env.posts.value.includes(post)) return
    const scope = env.scope(), school = env.school(), turn = generation, started = postStateVersion()
    const current = () => turn === generation && scope === env.scope() && school === env.school()
    pending.value = [...pending.value, post.id]
    try {
      const state = mergePostState(scope, await env.api.interactionState(school, post.id), started)
      if (!current()) return
      publishPostState(scope, state)
      env.posts.value = env.posts.value.map(item => item.id === post.id ? { ...item, ...state } : item)
      errors.value = { ...errors.value, [post.id]: '' }
    } catch (cause) {
      if (current()) {
        const message = env.failure(cause)
        if (!current()) return
        if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 404) {
          invalidatePost(scope, school, post.id)
          env.posts.value = env.posts.value.filter(item => item.id !== post.id)
        } else errors.value = { ...errors.value, [post.id]: message }
      }
    } finally { if (current()) pending.value = pending.value.filter(id => id !== post.id) }
  }
  return { pending, errors, like, retry, reset, loaded, share: (event?: PostShareEvent) => listPostShare(event, env.posts.value, env.school(), env.visible()) }
}
