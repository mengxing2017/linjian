import { serviceApi, type OperationEvent, type OperationOutcome } from './api'
import { scopeKey } from '../school-context/context'
import { telemetryQueue } from '../../app/telemetry'
export function sendServiceEvent(school: string, event: OperationEvent) {
  const scope = scopeKey()
  return telemetryQueue.run(signal => serviceApi.event(school, event, signal), () => scope === scopeKey())
}
export function recordInternalServiceClick(school: string, resourceId: string, cycle: string, clockOffset: number, placement: 'home_shortcut' | 'more_services', attempt: string) {
  void sendServiceEvent(school, { event_id: attempt, resource_id: resourceId, event_type: 'click', display_cycle: cycle, occurred_at: new Date(Date.now() + clockOffset).toISOString(), channel: null, target_version_id: null, placement, attempt_id: attempt })
}
export function sendServiceOutcome(school: string, scope: string, click: Promise<boolean>, event: OperationOutcome) {
  void click.then(accepted => accepted && scope === scopeKey()
    ? telemetryQueue.run(signal => serviceApi.outcome(school, event, signal), () => scope === scopeKey()) : false).catch(() => {})
}
