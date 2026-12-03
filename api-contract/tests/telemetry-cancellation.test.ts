import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createStatisticsClient } from '../src/modules/statistics'
import { createServiceOperationsClient, type OperationEvent, type OperationOutcome } from '../src/modules/operations'

it('propagates cancellation for activity, click and outcome writes without changing event bodies', async () => {
  const transport = vi.fn().mockResolvedValue({
    status: 200, headers: { 'content-type': 'application/vnd.api+json' },
    body: { data: { type: 'events', id: 'event', attributes: { accepted: true } } },
  })
  const client = createClient(transport)
  const signal = { aborted: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  const activity = { event_id: 'activity', kind: 'feed_open' as const, school_id: 'school' }
  const click = { event_id: 'click', event_type: 'click' } as OperationEvent
  const outcome = { event_id: 'outcome', click_id: 'click' } as OperationOutcome
  await createStatisticsClient(client).activity(activity, signal)
  await createServiceOperationsClient(client).event('school', click, signal)
  await createServiceOperationsClient(client).outcome('school', outcome, signal)
  expect(transport.mock.calls.map(call => call[0].signal)).toEqual([signal, signal, signal])
  expect(transport.mock.calls.map(call => JSON.parse(call[0].body).data.attributes.event_id)).toEqual(['activity', 'click', 'outcome'])
  signal.aborted = true
  await expect(createStatisticsClient(client).activity(activity, signal)).rejects.toMatchObject({ code: 'cancelled' })
  expect(transport).toHaveBeenCalledTimes(3)
})
