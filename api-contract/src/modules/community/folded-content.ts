import { decodeResource, invalidDocument, object, type ResourceObject } from '../../http/protocol'
import { validAuthorAvatar } from './author-avatar'
import type { CommunityPost, Comment, PersonallyHiddenPost, PersonallyHiddenComment } from './types'
export type { PersonallyHiddenPost, PersonallyHiddenComment, PostListItem, PostSummaryItem, CommentListItem } from './types'

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
export function isPersonallyHidden(value: unknown): value is PersonallyHiddenPost | PersonallyHiddenComment {
  return object(value) && value.state === 'personally_hidden'
}
export function foldedPost(value: Pick<CommunityPost, 'id' | 'school_id' | 'author_id' | 'author_name' | 'author_avatar_url' | 'author_avatar_version'>): PersonallyHiddenPost {
  return { id: value.id, school_id: value.school_id, state: 'personally_hidden', target_type: 'post', target_id: value.id,
    author_id: value.author_id ?? '', author_name: value.author_name,
    author_avatar_url: value.author_avatar_url ?? null, author_avatar_version: value.author_avatar_version ?? null }
}
export function foldedComment(value: Comment | PersonallyHiddenComment): PersonallyHiddenComment {
  return { id: value.id, school_id: value.school_id, state: 'personally_hidden', target_type: 'comment', target_id: value.id,
    post_id: value.post_id, parent_id: value.parent_id, root_id: value.root_id ?? value.id,
    author_id: value.author_id, author_name: value.author_name,
    ...(value.account_state === 'cancelled' ? { account_state: value.account_state } : {}),
    author_avatar_url: value.author_avatar_url ?? null, author_avatar_version: value.author_avatar_version ?? null }
}
export function validFoldedContent(value: unknown, school: string, type: 'post' | 'comment'): boolean {
  if (!object(value) || value.state !== 'personally_hidden' || value.school_id !== school || value.target_type !== type || !uuid(value.id) || value.target_id !== value.id || typeof value.author_name !== 'string' || !validAuthorAvatar(value, school, type === 'post' ? 'posts' : 'comments')) return false
  const cancelled = type === 'comment' && value.account_state === 'cancelled'
  if (cancelled ? value.author_id !== null : !uuid(value.author_id)) return false
  const allowed = ['id', 'school_id', 'state', 'target_type', 'target_id', 'author_id', 'author_name', 'author_avatar_url', 'author_avatar_version']
  if (type === 'comment') {
    if (cancelled) allowed.push('account_state')
    allowed.push('post_id', 'parent_id', 'root_id')
    if (!uuid(value.post_id) || !uuid(value.root_id) || !(value.parent_id === null || uuid(value.parent_id))) return false
    if ((value.parent_id === null) !== (value.id === value.root_id) || value.parent_id === value.id) return false
  }
  return Object.keys(value).every(key => allowed.includes(key))
}
export function readFoldedPost(resource: ResourceObject, school: string): PersonallyHiddenPost {
  const value = decodeResource(resource)
  if (resource.type !== 'personally-hidden-posts' || !validFoldedContent(value, school, 'post')) return invalidDocument()
  return value as unknown as PersonallyHiddenPost
}
