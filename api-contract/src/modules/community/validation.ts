import { decodeResource, invalidDocument, type ResourceObject } from '../../http/protocol'
import type { CommunityPost, PostInteractionState, PostSummary } from './types'
function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
export function readPost(resource: ResourceObject, school: string, id?: string): CommunityPost {
  const value = decodeResource(resource)
  if (
    resource.type !== 'posts' ||
    value.school_id !== school ||
    (id !== undefined && value.id !== id) ||
    typeof value.title !== 'string' ||
    typeof value.display_label !== 'string' || !value.display_label.trim() || Array.from(value.display_label).length > 80 ||
    !count(value.like_count) ||
    !count(value.comment_count)
  )
    return invalidDocument()
  return value as unknown as CommunityPost
}
export function readPostSummary(resource: ResourceObject, school: string): PostSummary {
  const value = decodeResource(resource)
  if (
    resource.type !== 'post-summaries' || value.school_id !== school ||
    typeof value.excerpt !== 'string' || Array.from(value.excerpt).length > 241 ||
    !(value.cover === null || typeof value.cover === 'string') ||
    typeof value.title !== 'string' || typeof value.author_id !== 'string' ||
    typeof value.author_name !== 'string' || typeof value.published_at_text !== 'string' ||
    typeof value.display_published_at !== 'string' ||
    typeof value.display_label !== 'string' || !value.display_label.trim() || Array.from(value.display_label).length > 80 ||
    !Array.isArray(value.tags) || value.tags.some(tag => typeof tag !== 'string') ||
    !count(value.revision) || !count(value.like_count) || !count(value.comment_count) ||
    !['pending', 'approved', 'rejected'].includes(String(value.audit_status)) ||
    !['visible', 'hidden', 'offline', 'deleted'].includes(String(value.visibility)) ||
    'content' in value || 'images' in value
  ) return invalidDocument()
  return value as unknown as PostSummary
}
export function readInteractionState(
  resource: ResourceObject | ResourceObject[] | null,
  school: string,
  id: string,
): PostInteractionState {
  if (!resource || Array.isArray(resource) || resource.type !== 'post-interaction-states')
    return invalidDocument()
  const value = decodeResource(resource)
  if (
    value.id !== id ||
    value.school_id !== school ||
    !count(value.like_count) ||
    !count(value.comment_count) ||
    !['pending', 'approved', 'rejected'].includes(String(value.audit_status)) ||
    !['visible', 'hidden', 'offline', 'deleted'].includes(String(value.visibility)) ||
    (value.phone_verification_required !== undefined && typeof value.phone_verification_required !== 'boolean') ||
    ['liked', 'collected', 'author_followed', 'can_interact', 'can_share'].some(
      (key) => typeof value[key] !== 'boolean',
    )
  )
    return invalidDocument()
  return value as unknown as PostInteractionState
}
