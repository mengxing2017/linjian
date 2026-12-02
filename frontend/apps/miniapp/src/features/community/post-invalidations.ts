import type { CommunityPost, PostInteractionState } from './api'

type Interaction = Pick<PostInteractionState, 'id' | 'school_id' | 'audit_status' | 'visibility' | 'liked' | 'like_count' | 'comment_count' | 'can_interact' | 'can_share' | 'phone_verification_required'>
const snapshots = new Map<string, { version: number; state: Interaction }>()
export const postStateVersion = () => sequence
export function publishPostState(scope: string, state: Interaction) {
  const target = JSON.stringify([scope, state.school_id, state.id])
  snapshots.delete(target)
  snapshots.set(target, { version: ++sequence, state })
  if (snapshots.size > 100) snapshots.delete(snapshots.keys().next().value!)
}
export function mergePostState<Value extends CommunityPost | PostInteractionState>(scope: string, value: Value, started: number): Value {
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
let sequence = 0
const key = (scope: string, school: string) => JSON.stringify([scope, school])
export const followVersion = (scope: string, school: string) => follows.get(key(scope, school)) ?? 0
// Independent of individual post acknowledgements: every following feed must
// observe relation changes, even if a different list consumed a post update.
export function invalidateFollow(scope: string, school: string) {
  follows.set(key(scope, school), ++sequence)
}
export function invalidatePost(scope: string, school: string, id: string, content = false, authorId?: string) {
  if (authorId) invalidateFollow(scope, school)
  const scopeKey = key(scope, school)
  const items = pending.get(scopeKey) ?? new Map<string, Invalidation>()
  const version = ++sequence
  items.set(id, { id, version, content: content || !!items.get(id)?.content, contentVersion: content ? version : (items.get(id)?.contentVersion ?? 0), authorId: authorId ?? items.get(id)?.authorId })
  pending.set(scopeKey, items)
  listeners.forEach(listener => listener({ scope, school, id }))
}
export function invalidatedPosts(scope: string, school: string) {
  return [...(pending.get(key(scope, school))?.values() ?? [])]
}
export function acknowledgePost(scope: string, school: string, id: string, version: number) {
  const scopeKey = key(scope, school)
  const items = pending.get(scopeKey)
  if (items?.get(id)?.version === version) items.delete(id)
  if (!items?.size) pending.delete(scopeKey)
}
export function clearPostInvalidations() {
  pending.clear()
  snapshots.clear()
  follows.clear()
}
