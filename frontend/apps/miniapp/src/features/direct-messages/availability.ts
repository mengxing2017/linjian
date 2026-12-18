import { computed, ref, watch } from 'vue'
import { credentials } from '../../app/credentials'
import { createCancellation } from '../../shared/cancellation'
import { session } from '../identity/session'
import { scopeKey } from '../school-context/context'
import { directMessagesApi } from './api'
import { createVisiblePoll } from './poll'

const status = ref<'unknown' | 'enabled' | 'disabled'>('unknown')
const scope = () => `${credentials.revision}:${scopeKey()}:${session.user?.id ?? ''}:${session.user?.bound_school_id ?? ''}`
let generation = 0
let revision = -1
let expiry: ReturnType<typeof setTimeout> | undefined
let foreground = false
let cancel: (() => void) | undefined

function invalidate() {
  generation++
  cancel?.()
  clearTimeout(expiry)
  status.value = 'unknown'
}

const poll = createVisiblePoll(async () => {
  if (!foreground || !session.user) return
  const turn = generation
  const cancellation = createCancellation()
  cancel = () => cancellation.abort()
  const timeout = setTimeout(cancel, 4000)
  try {
    const result = await directMessagesApi.availability(cancellation.signal)
    if (turn !== generation || result.revision < revision) return
    revision = result.revision
    clearTimeout(expiry)
    if (result.enabled) expiry = setTimeout(() => { status.value = 'unknown' }, 15_000)
    status.value = result.enabled ? 'enabled' : 'disabled'
  } finally {
    clearTimeout(timeout)
    cancel = undefined
  }
}, 10_000)

watch(scope, () => {
  revision = -1
  invalidate()
  if (foreground) void poll.start()
}, { flush: 'sync' })

export const directMessageAvailability = {
  status: computed(() => status.value),
  enabled: computed(() => status.value === 'enabled'),
  refresh: () => foreground ? poll.refresh() : Promise.resolve(),
  start() { foreground = true; return poll.start() },
  stop() { foreground = false; poll.stop(); invalidate() },
  reject(cause: unknown) {
    if (!cause || typeof cause !== 'object' || !('code' in cause) || cause.code !== 'direct_messages_disabled') return false
    invalidate()
    status.value = 'disabled'
    if (foreground) void poll.start()
    return true
  },
}
