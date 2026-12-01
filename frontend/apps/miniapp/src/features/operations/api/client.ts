import {
  createOperationsClient,
  createServiceOperationsClient,
} from '@linjian/api-contract/operations'
import { client } from '../../../app/api'
import { createResourceCache } from '../../../shared/resource-cache'
const operations = createOperationsClient(client)
const displays = createResourceCache<{ value: Awaited<ReturnType<typeof operations.display>>; receivedAt: number }>()
let displayScope = ''
export const operationsApi = {
  ...operations,
  async display(school: string, force = false, scope?: string) {
    if (!scope) return operations.display(school)
    if (scope !== displayScope) { displays.clear(); displayScope = scope }
    const cached = await displays.read(`${scope}:${school}`, async () => ({ value: await operations.display(school), receivedAt: Date.now() }), force)
    return { ...cached.value, server_time: new Date(Date.parse(cached.value.server_time) + Date.now() - cached.receivedAt).toISOString() }
  },
}
export const serviceApi = createServiceOperationsClient(client)
