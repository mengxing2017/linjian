import { serviceApi, type OperationEvent, type OperationOutcome } from './api'
import { scopeKey } from '../school-context/context'
import { telemetryQueue } from '../../app/telemetry'
export function sendServiceEvent(school: string, event: OperationEvent) {
  const scope = scopeKey()
  return telemetryQueue.run(signal => serviceApi.event(school, event, signal), () => scope === scopeKey())
}
export function sendServiceOutcome(school: string, scope: string, click: Promise<boolean>, event: OperationOutcome) {
  void click.then(accepted => accepted && scope === scopeKey()
    ? telemetryQueue.run(signal => serviceApi.outcome(school, event, signal), () => scope === scopeKey()) : false).catch(() => {})
}
