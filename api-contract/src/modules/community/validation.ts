import { decodeResource, invalidDocument, object, type ResourceObject } from '../../http/protocol'
import type { PostImage } from '../media/types'
import type { CommunityPost, PostInteractionState, PostSummary, Notification } from './types'
import { validAuthorAvatar } from './author-avatar'
import { validEmojiFields } from './emoji'
import { readFoldedPost, type PostListItem, type PostSummaryItem } from './folded-content'
export function isPostAdminHidden(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'post_admin_hidden'
}
export function readPostListItem(resource: ResourceObject, school: string): PostListItem {
  return resource.type === 'personally-hidden-posts' ? readFoldedPost(resource, school) : readPost(resource, school)
}
export function readPostSummaryItem(resource: ResourceObject, school: string): PostSummaryItem {
  return resource.type === 'personally-hidden-posts' ? readFoldedPost(resource, school) : readPostSummary(resource, school)
}
function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function imageItems(value: unknown, school: string): value is PostImage[] {
  if (!Array.isArray(value) || value.length > 9) return false
  return new Set(value.map(image => object(image) ? image.asset_id : undefined)).size === value.length &&
    value.every((image, position) => object(image) && image.position === position &&
      typeof image.asset_id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(image.asset_id) &&
      image.url === `/api/v1/schools/${encodeURIComponent(school)}/media/${image.asset_id}` &&
      image.thumbnail_url === `${image.url}?variant=feed` &&
      count(image.width) && Number(image.width) > 0 && Number(image.width) <= 8192 &&
      count(image.height) && Number(image.height) > 0 && Number(image.height) <= 8192 &&
      Number(image.width) * Number(image.height) <= 24000000 &&
      count(image.size_bytes) && Number(image.size_bytes) > 0 && Number(image.size_bytes) <= 1048576 &&
      image.mime_type === 'image/jpeg')
}
export function readPost(resource: ResourceObject, school: string, id?: string): CommunityPost {
  const value = decodeResource(resource)
  if (value.admin_author_only !== undefined && typeof value.admin_author_only !== 'boolean') return invalidDocument()
  if (value.state !== undefined && value.state !== 'available') return invalidDocument()
  if (value.audience !== undefined && value.audience !== 'public' && value.audience !== 'author_only') return invalidDocument()
  const images = value.image_items
  if (!validEmojiFields(value) || !validAuthorAvatar(value, school, 'posts')) return invalidDocument()
  if (
    resource.type !== 'posts' ||
    !imageItems(images, school) ||
    !Array.isArray(value.images) || value.images.length !== images.length ||
    value.images.some((source, position) => source !== images[position]?.url) ||
    !Array.isArray(value.image_asset_ids) || value.image_asset_ids.length !== images.length ||
    value.image_asset_ids.some((asset, position) => asset !== images[position]?.asset_id) ||
    value.school_id !== school ||
    (id !== undefined && value.id !== id) ||
    typeof value.is_top !== 'boolean' ||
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
  const validAuthor = value.account_state === 'cancelled' ? value.author_id === null :
    value.account_state === undefined && typeof value.author_id === 'string' && !!value.author_id
  if (value.state !== undefined && value.state !== 'available') return invalidDocument()
  if (value.audience !== undefined && value.audience !== 'public' && value.audience !== 'author_only') return invalidDocument()
  if (!validEmojiFields(value) || !validAuthorAvatar(value, school, 'posts')) return invalidDocument()
  if (
    resource.type !== 'post-summaries' || value.school_id !== school ||
    typeof value.excerpt !== 'string' || Array.from(value.excerpt).length > 241 ||
    !(value.cover === null || typeof value.cover === 'string') ||
    !imageItems(value.image_previews, school) ||
    value.image_count !== value.image_previews.length ||
    value.cover !== (value.image_previews[0]?.url ?? null) ||
    typeof value.is_top !== 'boolean' ||
    typeof value.title !== 'string' || !validAuthor ||
    typeof value.author_name !== 'string' || typeof value.published_at_text !== 'string' ||
    typeof value.display_published_at !== 'string' ||
    typeof value.display_label !== 'string' || !value.display_label.trim() || Array.from(value.display_label).length > 80 ||
    !Array.isArray(value.tags) || value.tags.some(tag => typeof tag !== 'string') ||
    !count(value.revision) || !count(value.like_count) || !count(value.comment_count) ||
    ['liked', 'can_interact', 'can_share'].some(field => typeof value[field] !== 'boolean') ||
    (value.phone_verification_required !== undefined && typeof value.phone_verification_required !== 'boolean') ||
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
  if (value.audience !== undefined && value.audience !== 'public' && value.audience !== 'author_only') return invalidDocument()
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

export function readNotification(value: Notification): Notification {
  for (const target of [value.target_post_id, value.target_comment_id]) {
    if (target !== null && (typeof target !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target))) return invalidDocument()
  }
  return value
}
