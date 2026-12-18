import { recordPerformance } from '../../shared/performance'
import { isPersonallyHidden, type PostListItem, type PostInteractionState } from './api'
import { forgetHomeFeedPost } from './home-feed-cache'

type Interaction = Pick<PostInteractionState, 'audience' | 'id' | 'school_id' | 'audit_status' | 'visibility' | 'liked' | 'like_count' | 'comment_count' | 'can_interact' | 'can_share' | 'phone_verification_required'>
const snapshots = new Map<string, { version: number; state: Interaction }>()
export const postStateVersion = () => sequence
export function publishPostState(scope: string, state: Interaction) {
  const target = JSON.stringify([scope, state.school_id, state.id])
  snapshots.delete(target)
  snapshots.set(target, { version: ++sequence, state })
  if (snapshots.size > 100) snapshots.delete(snapshots.keys().next().value!)
}
export function mergePostState<Value extends PostListItem | PostInteractionState>(scope: string, value: Value, started: number): Value {
  if (isPersonallyHidden(value)) return value
  const cached = snapshots.get(JSON.stringify([scope, value.school_id, value.id]))
  return cached && cached.version > started ? { ...value, ...cached.state } : value
}

interface Invalidation {
  id: string
  version: number
  content: boolean
  contentVersion: number
  authorId?: string
}
const pending = new Map<string, Map<string, Invalidation>>()
const follows = new Map<string, number>()
const listeners = new Set<(event: { scope: string; school: string; id: string }) => void>()
export function onPostInvalidated(listener: (event: { scope: string; school: string; id: string }) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const MAX_INVALIDATION_SCOPES = 16, MAX_PENDING_INVALIDATIONS = 100
let sequence = 0, refreshVersion = 0, preferenceRevision = 0
export const postRefreshVersion = () => refreshVersion
export const contentPreferenceVersion = () => preferenceRevision
function boundScopes<Value>(entries: Map<string, Value>) {
  if (entries.size > MAX_INVALIDATION_SCOPES) {
    entries.delete(entries.keys().next().value!)
    refreshVersion = sequence
  }
}
const key = (scope: string, school: string) => JSON.stringify([scope, school])
export const followVersion = (scope: string, school: string) => follows.get(key(scope, school)) ?? 0
// Independent of individual post acknowledgements: every following feed must
// observe relation changes, even if a different list consumed a post update.
export function invalidateFollow(scope: string, school: string) {
  const target = key(scope, school)
  follows.delete(target)
  follows.set(target, ++sequence)
  boundScopes(follows)
}
export function invalidatePost(scope: string, school: string, id: string, content = false, authorId?: string) {
  if (content) forgetHomeFeedPost(school, id)
  if (authorId) invalidateFollow(scope, school)
  const scopeKey = key(scope, school)
  const items = pending.get(scopeKey) ?? new Map<string, Invalidation>()
  const version = ++sequence
  items.set(id, { id, version, content: content || !!items.get(id)?.content, contentVersion: content ? version : (items.get(id)?.contentVersion ?? 0), authorId: authorId ?? items.get(id)?.authorId })
  if (items.size > MAX_PENDING_INVALIDATIONS) {
    items.delete(items.keys().next().value!)
    refreshVersion = sequence
  }
  pending.delete(scopeKey)
  pending.set(scopeKey, items)
  boundScopes(pending)
  listeners.forEach(listener => listener({ scope, school, id }))
}
export function invalidatedPosts(scope: string, school: string, ids?: Iterable<string>) {
  const started = Date.now(), items = pending.get(key(scope, school))
  const result: Invalidation[] = []
  if (ids) {
    for (const id of ids) { const item = items?.get(id); if (item) result.push(item) }
  } else if (items) result.push(...items.values())
  recordPerformance({ stage: 'invalidation_select', durationMs: Date.now() - started, count: result.length })
  return result
}
export function acknowledgePost(scope: string, school: string, id: string, version: number) {
  const scopeKey = key(scope, school)
  const items = pending.get(scopeKey)
  if (items?.get(id)?.version === version) items.delete(id)
  if (!items?.size) pending.delete(scopeKey)
}
export function clearPostInvalidations() {
  pending.clear()
  hiddenPosts.clear()
  snapshots.clear()
  follows.clear()
  refreshVersion = ++sequence
}

// A separate preference snapshot prevents older list responses restoring hidden text.
const hiddenPosts = new Map<string, boolean>()
const preferenceKey = (scope: string, school: string, id: string) => JSON.stringify([scope, school, id])
export function markPostHidden(scope: string, school: string, id: string, hidden: boolean) {
  if (hidden) { snapshots.delete(JSON.stringify([scope, school, id])); forgetHomeFeedPost(school, id) }
  const key = preferenceKey(scope, school, id)
  hiddenPosts.delete(key)
  hiddenPosts.set(key, hidden)
  if (hiddenPosts.size > 1000) hiddenPosts.delete(hiddenPosts.keys().next().value!)
}
export function isPostHidden(scope: string, school: string, id: string) { return hiddenPosts.get(preferenceKey(scope, school, id)) === true }
export function filterVisiblePosts<T extends { id: string }>(scope: string, school: string, posts: T[]) { return posts.filter(post => !isPostHidden(scope, school, post.id)) }
export function maskPostList(scope: string, school: string, posts: PostListItem[]): PostListItem[] {
  return posts.filter(post => !isPersonallyHidden(post) && !isPostHidden(scope, school, post.id))
}
export function invalidatePostLists() { refreshVersion = ++sequence }
export function invalidatePreference() { preferenceRevision++; invalidatePostLists() }
