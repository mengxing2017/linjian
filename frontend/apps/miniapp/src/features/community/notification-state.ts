import { accountNotificationsApi } from './api'
import { createNotificationSummary } from './notification-summary'
import { session } from '../identity/session'
import { scopeKey } from '../school-context/context'
import { handlePageError } from '../../shared/use-page'

export const notificationSummary = createNotificationSummary({
  scope: () => session.user
    ? { key: `${scopeKey()}:${session.user.id}:${session.user.bound_school_id ?? ''}`, school: session.user.bound_school_id ?? '' }
    : undefined,
  read: () => accountNotificationsApi.summary(),
  failure: handlePageError,
})
