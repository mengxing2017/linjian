import { session } from '../identity/session'
import { statisticsApi, type ActivityInput } from './api'
import { telemetryQueue } from '../../app/telemetry'
import { scopeKey } from '../school-context/context'
let sequence = 0
export function recordPage(kind: ActivityInput['kind'], school: string, post?: string) {
  if (!session.user || !school) return
  const user = session.user.id
  const scope = scopeKey()
  // UUID v4 shape; this identifier is only for deduplication, never authorization.
  const event_id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16 + sequence++) % 16 | 0
    return (char === 'x' ? random : (random & 3) | 8).toString(16)
  })
  const input: ActivityInput = {
    event_id,
    kind,
    school_id: school,
    ...(post ? { post_id: post } : {}),
  }
  void telemetryQueue.run(signal => statisticsApi.activity(input, signal),
    () => session.user?.id === user && scopeKey() === scope, [0, 1000])
}
