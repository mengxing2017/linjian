import type { Cancellation, Client } from '../../http/client'
import { invalidDocument, decodeResource } from '../../http/protocol'
import { readNotification } from './validation'
import { pageQuery } from './query'
import type { Notification, NotificationKind, SchoolChangeResult, VerificationResult } from './types'

export type AccountNotificationFilter = { kind?: NotificationKind | 'school_change_result' | 'verification_result'; category?: 'system' }
export type AccountNotification = Notification & ({ scope: 'school'; school_id: string; payload: null } | {
  scope: 'account'; school_id: null; kind: 'school_change_result'; payload: SchoolChangeResult
} | { scope: 'account'; school_id: null; kind: 'verification_result'; payload: VerificationResult })
export interface AccountNotificationSummary {
  id: string
  unread_count: number
  comment: number
  like: number
  follow: number
  system: number
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function readNotice(value: Notification): AccountNotification {
  readNotification(value)
  const follower = value.follow_actor
  if (follower !== undefined && (
    value.scope !== 'school' || value.kind !== 'follow' ||
    (follower !== null && (typeof follower !== 'object' || typeof follower.id !== 'string' ||
      !uuid.test(follower.id) || follower.id !== value.object_id ||
      typeof follower.nickname !== 'string' || !follower.nickname.trim()))
  )) return invalidDocument()
  if (value.scope === 'school' && typeof value.school_id === 'string' && uuid.test(value.school_id) && value.payload === null) return value as AccountNotification
  const payload = value.payload
  if (value.scope !== 'account' || value.school_id !== null || !payload || payload.version !== 1 ||
      !uuid.test(payload.request_id) || payload.request_id !== value.object_id ||
      !Number.isFinite(Date.parse(payload.closed_at)) || value.target_post_id !== null || value.target_comment_id !== null) return invalidDocument()
  if (value.kind === 'verification_result' && 'verification_kind' in payload &&
      ['student', 'merchant'].includes(payload.verification_kind) && ['approved', 'rejected'].includes(payload.status)) return value as AccountNotification
  if (value.kind !== 'school_change_result' || !('to_school_id' in payload) || !['approved', 'rejected', 'invalidated'].includes(payload.status) ||
      !uuid.test(payload.to_school_id) || typeof payload.to_school_name !== 'string' || typeof payload.reason_code !== 'string') return invalidDocument()
  return value as AccountNotification
}
export function createAccountNotificationsClient(client: Client) {
  return {
    async notifications(page = 1, filter: AccountNotificationFilter = {}) {
      if ((filter.kind !== undefined && filter.category !== undefined) ||
          (filter.category !== undefined && filter.category !== 'system') ||
          (filter.kind !== undefined && !['comment', 'like', 'follow', 'moderation', 'school_change_result', 'verification_result'].includes(filter.kind))) throw new Error('消息分类无效')
      const suffix = filter.category ? '&category=system' : filter.kind ? `&kind=${encodeURIComponent(filter.kind)}` : ''
      const result = await client.requestCollection<Notification>(`/api/v1/miniapp/notifications?${pageQuery(page)}${suffix}&verification_results=true`)
      return { ...result, items: result.items.map(readNotice) }
    },
    async summary(signal?: Cancellation) {
      const document = await client.requestDocument('/api/v1/miniapp/notification-summary', 'GET', undefined, signal)
      const resource = document.data
      if (!resource || Array.isArray(resource) || resource.type !== 'account-notification-summaries') return invalidDocument()
      const value = decodeResource(resource)
      for (const key of ['unread_count', 'comment', 'like', 'follow', 'system']) {
        if (typeof value[key] !== 'number' || !Number.isSafeInteger(value[key]) || value[key] < 0) return invalidDocument()
      }
      return value as unknown as AccountNotificationSummary
    },
    read: (id: string) => client.requestResource<null>(`/api/v1/miniapp/notifications/${encodeURIComponent(id)}/read`, 'POST'),
    remove: (id: string) => client.requestResource<null>(`/api/v1/miniapp/notifications/${encodeURIComponent(id)}`, 'DELETE'),
    readAll: () => client.requestResource<null>('/api/v1/miniapp/notifications/read-all', 'POST'),
  }
}
