import { createBestEffortQueue } from '../shared/best-effort-queue'
import { onScopeChange } from '../features/school-context/context'

export const telemetryQueue = createBestEffortQueue()
onScopeChange(() => telemetryQueue.clear())
