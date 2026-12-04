import { textExcerpt } from '@linjian/emoji-data'
import { isPersonallyHidden, type CommunityPost, type PostListItem, type PostSummaryItem } from './api'
import { postAuditLabel, postVisibilityLabel } from './post-status'

export const FEED_SUMMARY_LENGTH = 240

export function postFeedTags(tags: readonly string[] = []) {
  const unique = [...new Set(tags.map(tag => tag.trim()).filter(Boolean))]
  return { visible: unique.slice(0, 2), remaining: Math.max(0, unique.length - 2) }
}

export function feedExcerpt(value: string, limit = FEED_SUMMARY_LENGTH) {
  return textExcerpt(value, limit)
}

export function feedSummary(summary: PostSummaryItem): PostListItem {
  if (isPersonallyHidden(summary)) return summary
  const { excerpt, image_previews, ...fields } = summary
  return { ...fields, content: excerpt, content_segments: summary.excerpt_segments ?? null, images: image_previews.map(image => image.url), image_items: image_previews, image_asset_ids: image_previews.map(image => image.asset_id) }
}

export function placeholderFeedPost(): CommunityPost {
  return { id: '', author_name: '', published_at_text: '', title: '', content: '', images: [] } as unknown as CommunityPost
}

export function postFeedCopy(post: Pick<CommunityPost, 'title' | 'content'>) {
  const title = post.title?.trim() ?? ''
  const content = post.content.trim()
  const normalizedTitle = title.replace(/\s+/g, '')
  const normalizedContent = content.replace(/\s+/g, '')
  return {
    title: content && normalizedTitle !== normalizedContent ? title : '',
    summary: feedExcerpt(content || title),
  }
}

export function postFeedStatus(post: Pick<CommunityPost, 'audience' | 'visibility' | 'audit_status'>) {
  return [post.audience === 'author_only' ? '🔒 仅自己可见' : '', post.visibility === 'visible' ? '' : `状态：${postVisibilityLabel(post.visibility)}`, postAuditLabel(post.audit_status)].filter(Boolean).join(' · ')
}
