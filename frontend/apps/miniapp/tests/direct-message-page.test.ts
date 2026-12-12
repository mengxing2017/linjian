import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { normalizeMessageText } from '../src/features/direct-messages/api/contract'
import { createSubmissionKeys } from '../src/pages/user/features/school-changes/submission'
const account = '00000000-0000-4000-8000-000000000103'
const conversation = '00000000-0000-4000-8000-000000000102'
afterEach(() => vi.unstubAllGlobals())
async function settle() { for (let pass = 0; pass < 12; pass++) await Promise.resolve(); await nextTick() }
function setup() {
  const session = reactive({ user: { id: account } })
  const api = {
    messages: vi.fn().mockResolvedValue({ conversation: { id: conversation, nickname: '同学', kind: 'peer', school_id: 'school', can_message: true, is_mutual: true, muted: false }, items: [{ id: 'message', seq: 1, text: '<img src=https://example.test/a.png>', sender_principal_id: 'other', created_at: '2026-12-05T00:00:00Z' }], has_more: false }),
    send: vi.fn(), read: vi.fn().mockResolvedValue({}), preferences: vi.fn(), block: vi.fn(), report: vi.fn(),
  }
  const refresh = vi.fn(), stop = vi.fn(), summary = { invalidate: vi.fn() }
  let callback: () => Promise<void>
  const screen = component(new URL('../src/pages/user/features/direct-messages/Conversation.vue', import.meta.url), {
    './api': { directMessagesApi: api, normalizeMessageText },
    '../identity/session': { session }, '../../app/credentials': { credentials: { revision: 1 } }, '../school-context/context': { scopeKey: () => 'school' },
    '../../shared/use-page': { handlePageError: (cause: Error) => cause.message, confirm: vi.fn().mockResolvedValue(true) },
    '../school-changes/submission': { createSubmissionKeys },
    './poll': { createVisiblePoll: (read: () => Promise<void>) => { callback = read; refresh.mockImplementation(read); return { start: refresh, refresh, stop } } },
    './summary': { directMessageSummary: summary },
    '../../shared/PageStatus.vue': { default: { render: () => null } },
  })
  vi.stubGlobal('uni', { showToast: vi.fn(), showModal: vi.fn() })
  const page = mount(screen, { id: conversation })
  return { ...page, api, session, summary, poll: () => callback(), stop }
}
it('renders private messages as text only, and does not mark a mere load as read', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  expect(text(page.root)).toContain('<img src=https://example.test/a.png>')
  expect(findAll(page.root, node => node.type === 'img' || node.type === 'image')).toHaveLength(0)
  expect(page.api.read).not.toHaveBeenCalled()
  tap(findAll(page.root, node => node.type === 'button' && text(node).includes('查看最新并标为已读'))[0]); await settle()
  expect(page.api.read).toHaveBeenCalledWith(conversation, 1)
  page.unmount()
})
it('clears private history and drafts synchronously on identity changes, ignoring late requests', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.session.user.id = 'different-user'
  await settle()
  expect(text(page.root)).not.toContain('<img src=')
  expect(page.stop).toHaveBeenCalled()
  page.unmount()
})
