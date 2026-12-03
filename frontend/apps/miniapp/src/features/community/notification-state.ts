import { accountNotificationsApi } from './api'
import { createNotificationSummary } from './notification-summary'
import { session } from '../identity/session'
import { schoolContext } from '../school-context/context'
import { credentials } from '../../app/credentials'
import { handlePageError } from '../../shared/use-page'

export const notificationSummary = createNotificationSummary({
  scope: () => session.user
    ? { key: `${credentials.revision}:${schoolContext.generation}:${session.user.id}:${session.user.bound_school_id ?? ''}`, school: session.user.bound_school_id ?? '' }
    : undefined,
  read: (_school, signal) => accountNotificationsApi.summary(signal),
  failure: handlePageError,
})
