import { decodeResource, invalidDocument, object, type ResourceObject } from '../../http/protocol'
import type { CommentContext, CommentLikeState, CommentThread } from './types'
import { validAuthorAvatar } from './author-avatar'
import { validEmojiFields } from './emoji'
import { isPersonallyHidden, validFoldedContent, type CommentListItem } from './folded-content'

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function readCommentLikeState(resource: ResourceObject | ResourceObject[] | null, school: string, post: string, comment: string): CommentLikeState {
  if (!resource || Array.isArray(resource) || resource.type !== 'comment-like-states') return invalidDocument()
  const value = decodeResource(resource)
  if (value.id !== comment || value.school_id !== school || value.post_id !== post ||
      !count(value.like_count) || typeof value.liked !== 'boolean' || (value.liked && value.like_count === 0)) return invalidDocument()
  return { id: comment, school_id: school, post_id: post, liked: value.liked, like_count: value.like_count }
}

function comment(value: unknown, school: string, post: string, root: string): value is CommentListItem {
  if (isPersonallyHidden(value)) return validFoldedContent(value, school, 'comment') && value.target_type === 'comment' && value.post_id === post && value.root_id === root
  if (!validEmojiFields(value) || !uuid(root) || !object(value) || !uuid(value.id) || value.school_id !== school || value.post_id !== post || value.root_id !== root ||
      !(value.author_id === null || uuid(value.author_id)) || typeof value.author_name !== 'string' || typeof value.content !== 'string' ||
      typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at)) ||
      !count(value.revision) || value.revision < 1 || value.deleted !== false || value.visibility !== 'visible' ||
      !['pending', 'approved', 'rejected'].includes(String(value.audit_status))) return false
  const context = value.reply_context
  if (value.like_count !== undefined || value.liked !== undefined || value.can_like !== undefined) {
    if (!count(value.like_count) || typeof value.liked !== 'boolean' || typeof value.can_like !== 'boolean' ||
        (value.liked && value.like_count === 0)) return false
  }
  if (!validAuthorAvatar(value, school, 'comments')) return false
  if (value.parent_id === null) return value.id === root && context === null
  if (!uuid(value.parent_id) || value.parent_id === value.id || value.id === root || !object(context)) return false
  if (context.state === 'unavailable') return Object.keys(context).length === 1
  if (context.state === 'personally_hidden') return context.id === value.parent_id && Object.keys(context).length === 2
  return context.state === 'available' && context.id === value.parent_id &&
    (context.author_id === null || uuid(context.author_id)) && typeof context.author_name === 'string' &&
    typeof context.excerpt === 'string' && Array.from(context.excerpt).length <= 80
}

function thread(value: Record<string, unknown>, school: string, post: string, root: string, preview: boolean) {
  return uuid(root) && value.school_id === school && value.post_id === post && count(value.reply_count) &&
    (value.has_more_replies === undefined || typeof value.has_more_replies === 'boolean') &&
    (value.root_state === undefined || (value.root_state === 'available' ? value.root !== null && !isPersonallyHidden(value.root) : value.root_state === 'personally_hidden' ? isPersonallyHidden(value.root) : value.root_state === 'unavailable' && value.root === null)) &&
    (value.root === null || (comment(value.root, school, post, root) && value.root.id === root)) &&
    Array.isArray(value.replies) && value.replies.length <= (preview ? 2 : 100) &&
    value.replies.every(item => comment(item, school, post, root) && item.id !== root) &&
    new Set(value.replies.map(item => item.id)).size === value.replies.length
}

export function readCommentThread(resource: ResourceObject, school: string, post: string): CommentThread {
  const value = decodeResource(resource)
  if (resource.type !== 'comment-threads' || typeof value.id !== 'string' || !thread(value, school, post, value.id, true)) return invalidDocument()
  return value as unknown as CommentThread
}

export function readCommentReply(resource: ResourceObject, school: string, root: string): CommentListItem {
  const value = decodeResource(resource)
  if (resource.type !== (isPersonallyHidden(value) ? 'personally-hidden-comments' : 'comments') || !uuid(value.post_id) || !comment(value, school, value.post_id, root) || value.id === root) return invalidDocument()
  return value as unknown as CommentListItem
}

export function readCommentListItem(resource: ResourceObject, school: string, post: string): CommentListItem {
  const value = decodeResource(resource)
  if (resource.type !== (isPersonallyHidden(value) ? 'personally-hidden-comments' : 'comments') || !uuid(value.root_id) || !comment(value, school, post, value.root_id)) return invalidDocument()
  return value as unknown as CommentListItem
}

export function readCommentContext(resource: ResourceObject | ResourceObject[] | null, school: string, post: string, target: string): CommentContext {
  if (!resource || Array.isArray(resource) || resource.type !== 'comment-contexts') return invalidDocument()
  const value = decodeResource(resource)
  const page = value.page
  if (value.id !== target || value.target_id !== target || typeof value.root_id !== 'string' ||
      !thread(value, school, post, value.root_id, false) || !object(page) ||
      !count(page.number) || page.number < 1 || !count(page.size) || page.size < 1 || page.size > 100 || typeof page.has_more !== 'boolean' ||
      !Array.isArray(value.replies) || value.replies.length > page.size ||
      (target !== value.root_id && !value.replies.some(item => object(item) && item.id === target)) ||
      (target === value.root_id && value.root === null)) return invalidDocument()
  return value as unknown as CommentContext
}
