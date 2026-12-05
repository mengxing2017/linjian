import { createNotificationSummary } from '../community/notification-summary'
import { directMessagesApi } from './api'
import { credentials } from '../../app/credentials'
import { session } from '../identity/session'
import { scopeKey } from '../school-context/context'
import { handlePageError } from '../../shared/use-page'
import { createVisiblePoll } from './poll'

export const directMessageSummary = createNotificationSummary({
  scope: () => session.user ? { key: `${credentials.revision}:${scopeKey()}:${session.user.id}:${session.user.bound_school_id ?? ''}`, school: session.user.bound_school_id ?? '' } : undefined,
  read: async (_school, signal) => ({ unread_count: (await directMessagesApi.summary(signal)).reminder_count }),
  failure: handlePageError,
})
export const directMessageSummaryPoll = createVisiblePoll(() => directMessageSummary.refresh(), 30_000)
