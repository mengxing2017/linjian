import type { Notification } from './api'
import { validPostTarget } from '../identity/return-target'
import { userHomePath } from './user-home-navigation'

export function followNotificationTarget(item: Notification, school: string): string | undefined {
  const follower = item.follow_actor
  if (item.kind !== 'follow' || item.scope !== 'school' || item.school_id !== school ||
      !follower?.nickname.trim() || follower.id !== item.object_id) return
  return userHomePath(school, follower.id)
}

export function notificationTarget(item: Notification, school: string): string | undefined {
  if (item.kind !== 'like' && item.kind !== 'comment') return
  if (item.school_id !== undefined && item.school_id !== school) return
  if (typeof item.target_post_id !== 'string' || !validPostTarget(school, item.target_post_id)) return
  const path = `/pages/index/detail?school=${encodeURIComponent(school)}&id=${encodeURIComponent(item.target_post_id)}`
  const comment = typeof item.target_comment_id === 'string' && validPostTarget(school, item.target_comment_id) ? `&comment=${encodeURIComponent(item.target_comment_id)}` : ''
  return item.kind === 'comment' ? `${path}&intent=comments${comment}` : path
}
