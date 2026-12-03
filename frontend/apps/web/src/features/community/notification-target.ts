import type { Row } from './api'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function notificationTarget(item: Row, school: string) {
  if (!uuid.test(school) || (item.kind !== 'comment' && item.kind !== 'like')) return
  if (item.school_id !== undefined && item.school_id !== school) return
  if (typeof item.target_post_id !== 'string' || !uuid.test(item.target_post_id)) return
  const path = `/community/${encodeURIComponent(school)}/posts/${encodeURIComponent(item.target_post_id)}`
  if (item.kind === 'comment' && typeof item.target_comment_id === 'string' && uuid.test(item.target_comment_id))
    return `${path}?comment=${encodeURIComponent(item.target_comment_id)}`
  return path
}
