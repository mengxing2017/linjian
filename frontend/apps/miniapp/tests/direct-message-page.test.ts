import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { computed, nextTick, reactive, ref } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { normalizeMessageText } from '../src/features/direct-messages/api/contract'
import { createSubmissionKeys } from '../src/pages/user/features/school-changes/submission'
const account = '00000000-0000-4000-8000-000000000103'
const conversation = '00000000-0000-4000-8000-000000000102'
const message = (seq: number, content = `消息 ${seq}`, sender = 'other') => ({ id: `message-${seq}`, seq, text: content, sender_principal_id: sender, created_at: '2026-12-05T00:00:00Z' })
const snapshot = (items = [message(1, '<img src=https://example.test/a.png>')], last_seq = items.at(-1)?.seq ?? 0, has_more = false) => ({ conversation: { id: conversation, nickname: '同学', kind: 'peer', school_id: 'school', can_message: true, is_mutual: true, muted: false, last_seq, last_read_seq: 0, unread_count: last_seq ? 1 : 0 }, items, has_more })
const folder = new URL('../src/pages/user/features/direct-messages/', import.meta.url)
afterEach(() => vi.unstubAllGlobals())
async function settle() { for (let pass = 0; pass < 12; pass++) await Promise.resolve(); await nextTick() }
it('uses class-only selectors in direct-message component styles', () => {
  for (const name of ['Conversation.vue', 'MessageComposer.vue', 'MessageAvatar.vue']) {
    const source = readFileSync(new URL(name, folder), 'utf8')
    const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
    expect(styles).not.toMatch(/(?:^|[,\s])(?:button|text|image|view)(?:[\s.#:\[]|$)/m)
    expect(styles).not.toMatch(/\[disabled\]|:first-child/)
  }
  const composer = readFileSync(new URL('MessageComposer.vue', folder), 'utf8')
  expect(composer).toContain("'send-disabled': !canSend")
  expect(composer).toContain('class="emoji-item"')
  expect(readFileSync(new URL('MessageAvatar.vue', folder), 'utf8')).toContain('class="message-avatar-image"')
  expect(readFileSync(new URL('Conversation.vue', folder), 'utf8')).toContain('class="feedback-message"')
})
function setup() {
  const session = reactive({ user: { id: account } })
  const api = {
    messages: vi.fn().mockResolvedValue(snapshot()),
    send: vi.fn(), read: vi.fn().mockResolvedValue({}), preferences: vi.fn(), block: vi.fn(), report: vi.fn(),
  }
  const refresh = vi.fn(), stop = vi.fn(), summary = { invalidate: vi.fn() }
  const status = ref('enabled')
  let callback: () => Promise<void>
  const screen = component(new URL('Conversation.vue', folder), {
    './api': { directMessagesApi: api, normalizeMessageText },
    '../identity/session': { session }, '../../app/credentials': { credentials: { revision: 1 } }, '../school-context/context': { scopeKey: () => 'school' },
    '../../shared/use-page': { handlePageError: (cause: Error) => cause.message, confirm: vi.fn().mockResolvedValue(true) },
    '../school-changes/submission': { createSubmissionKeys },
    './poll': { createVisiblePoll: (read: () => Promise<void>) => { callback = read; refresh.mockImplementation(read); return { start: refresh, refresh, stop } } },
    './summary': { directMessageSummary: summary },
    '../../../../features/direct-messages/availability': { directMessageAvailability: { status, enabled: computed(() => status.value === 'enabled'), refresh: vi.fn(), reject: (cause: { code?: string }) => { if (cause.code !== 'direct_messages_disabled') return false; status.value = 'disabled'; return true } } },
    '../../../../app/navigation': { switchRoot: vi.fn() },
    '../../../../features/miniapp-users/profile-display': { cachedProfileDisplay: () => undefined, readProfileDisplay: vi.fn().mockResolvedValue({ avatar_url: null }) },
    './MessageComposer.vue': { default: component(new URL('MessageComposer.vue', folder), { '../../../../features/direct-messages/api': { normalizeMessageText } }) },
    './MessageAvatar.vue': { default: component(new URL('MessageAvatar.vue', folder), { '../../../../features/miniapp-users/avatar-files': { releaseAvatars: vi.fn(), avatarFile: vi.fn() } }) },
  })
  const query = { in: () => query, select: () => query, selectAll: () => query, boundingClientRect: () => query, exec: (callback: (result: unknown[]) => void) => callback([{ top: 0, bottom: 400, height: 400 }, { top: 0, bottom: 390, height: 390 }, []]) }
  const platform = { showToast: vi.fn(), showModal: vi.fn(), hideKeyboard: vi.fn(), getWindowInfo: () => ({ windowHeight: 650 }), createSelectorQuery: () => query, getSelectedTextRange: vi.fn().mockImplementation(({ success }) => success({ start: 1, end: 2 })) }
  vi.stubGlobal('uni', platform)
  const page = mount(screen, { id: conversation })
  const button = (label: string) => findAll(page.root, node => node.type === 'button' && text(node).includes(label))[0]
  const field = () => findAll(page.root, node => node.type === 'textarea')[0].props as Record<string, (...args: unknown[]) => void>
  const scroll = () => findAll(page.root, node => node.type === 'scroll-view')[0].props as Record<string, (...args: unknown[]) => void>
  return { ...page, api, session, summary, poll: () => callback(), stop, button, field, scroll, status }
}
it('clears visible history and prevents more reads when messaging closes', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  expect(text(page.root)).toContain('<img src=https://example.test/a.png>')
  page.status.value = 'disabled'; await settle()
  const calls = page.api.messages.mock.calls.length
  await page.poll()
  expect(page.api.messages).toHaveBeenCalledTimes(calls)
  expect(text(page.root)).toContain('私信功能已关闭')
  expect(text(page.root)).not.toContain('<img src=')
  page.unmount()
})
it('renders private messages as text only, and does not mark a mere load as read', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  expect(text(page.root)).toContain('<img src=https://example.test/a.png>')
  expect(findAll(page.root, node => node.type === 'img' || node.type === 'image')).toHaveLength(0)
  page.scroll().onScrolltolower()
  expect(page.api.read).not.toHaveBeenCalled()
  tap(findAll(page.root, node => node.type === 'button' && text(node).includes('查看最新并标为已读'))[0]); await settle()
  expect(page.api.read).toHaveBeenCalledWith(conversation, 1)
  page.unmount()
})
it('keeps history in place during probes and reloads the latest snapshot before marking it', async () => {
  const page = setup()
  page.api.messages.mockResolvedValueOnce(snapshot([message(31)], 31, true))
  await page.exposed.value.show(); await settle()
  page.api.messages.mockResolvedValueOnce(snapshot([message(30)], 31, false))
  tap(page.button('加载更早消息')); await settle()
  expect(page.api.messages).toHaveBeenLastCalledWith(conversation, { before: 31 })
  page.api.messages.mockResolvedValueOnce(snapshot([message(32)], 32))
  await page.poll(); await settle()
  expect(text(page.root)).toContain('消息 30')
  expect(text(page.root)).not.toContain('消息 32')
  page.api.messages.mockRejectedValueOnce(new Error('暂时无法刷新'))
  tap(page.button('查看最新并标为已读')); await settle()
  expect(text(page.root)).toContain('消息 30')
  expect(page.api.read).not.toHaveBeenCalled()
  page.api.messages.mockResolvedValueOnce(snapshot([message(32)], 32))
  tap(page.button('查看最新并标为已读')); await settle()
  expect(page.api.messages).toHaveBeenLastCalledWith(conversation, undefined)
  expect(page.api.read).toHaveBeenLastCalledWith(conversation, 32)
  expect(text(page.root)).not.toContain('消息 30')
  page.unmount()
})
it('does not read a partially caught-up increment on user scroll', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.api.messages.mockResolvedValueOnce(snapshot([message(2)], 3, true))
  await page.poll(); await settle()
  expect(page.api.messages).toHaveBeenLastCalledWith(conversation, { after: 1 })
  page.scroll().onTouchmove(); page.scroll().onScrolltolower()
  expect(page.api.read).not.toHaveBeenCalled()
  page.api.messages.mockResolvedValueOnce(snapshot([message(3)], 3))
  await page.poll(); await settle()
  expect(page.api.messages).toHaveBeenLastCalledWith(conversation, { after: 2 })
  page.scroll().onTouchmove(); page.scroll().onScrolltolower()
  await settle()
  expect(page.api.read).toHaveBeenCalledWith(conversation, 3)
  page.unmount()
})
it('preserves the draft across collapse, inserts a platform emoji at the selection and restores the keyboard', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.field().onFocus(); page.field().onInput({ detail: { value: '甲乙丙', cursor: 2 } }); await settle()
  const toggle = findAll(page.root, node => node.props['aria-label'] === '选择表情')[0]
  ;(toggle.props.onTouchstart as () => void)(); tap(toggle); await settle()
  tap(findAll(page.root, node => node.props['aria-label'] === '露齿笑')[0]); await settle()
  expect(page.field().value).toBe('甲😀丙')
  tap(findAll(page.root, node => node.props['aria-label'] === '返回键盘')[0]); await settle()
  expect(page.field()['selection-start']).toBe(3)
  tap(page.button('收起')); await settle()
  expect(page.field().value).toBe('甲😀丙')
  expect(text(page.root)).not.toContain('草稿 · 点输入框继续')
  expect(page.button('发送').props.disabled).toBe(false)
  page.unmount()
})
it('collapses and hides the keyboard on blank taps while preserving a sendable draft', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.field().onFocus(); page.field().onInput({ detail: { value: '保留的私信', cursor: 5 } })
  page.field().onKeyboardheightchange({ detail: { height: 280 } }); await settle()
  expect(text(page.root)).toContain('写私信')
  const content = findAll(page.root, node => node.props.class === 'dm-content')[0]
  const onTap = content.props.onTap as (event: unknown) => void
  onTap({ target: {}, currentTarget: content }); await settle()
  expect(text(page.root)).toContain('写私信')
  onTap({ target: content, currentTarget: content }); await settle()
  expect(text(page.root)).not.toContain('写私信')
  expect(uni.hideKeyboard).toHaveBeenCalled()
  expect(page.field().value).toBe('保留的私信')
  expect(page.button('发送').props.disabled).toBe(false)
  page.api.send.mockResolvedValueOnce(message(2, '保留的私信', account))
  tap(page.button('发送')); await settle()
  expect(page.api.send).toHaveBeenCalledWith(conversation, expect.objectContaining({ text: '保留的私信' }))
  page.unmount()
})
it('offers keyboard dismissal in a short viewport without losing the draft', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.field().onFocus()
  page.field().onInput({ detail: { value: '横屏草稿' } })
  page.field().onKeyboardheightchange({ detail: { height: 530 } }); await settle()
  expect(text(page.root)).toContain('空间不足')
  tap(page.button('收起键盘')); await settle()
  expect(uni.hideKeyboard).toHaveBeenCalled()
  expect(page.field().value).toBe('横屏草稿')
  expect(page.button('发送').props.disabled).toBe(false)
  page.unmount()
})
it('retries the original payload without clearing a newer draft and renders a right-side own avatar', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.field().onInput({ detail: { value: '原文😀' } }); await settle()
  page.api.send.mockRejectedValueOnce(new Error('网络中断'))
  tap(page.button('发送')); await settle()
  const payload = page.api.send.mock.calls[0][1]
  expect(payload.text).toBe('原文😀')
  page.field().onInput({ detail: { value: '新草稿' } }); await settle()
  const sent = message(2, '原文😀', account)
  page.api.send.mockResolvedValueOnce(sent)
  page.api.messages.mockResolvedValueOnce(snapshot([message(1), sent]))
  tap(page.button('重试')); await settle()
  expect(page.api.send).toHaveBeenLastCalledWith(conversation, payload)
  expect(page.field().value).toBe('新草稿')
  const own = findAll(page.root, node => node.props['aria-label'] === '我发送的消息')[0]
  expect(text(own.children.at(-1)!)).toBe('我')
  expect(page.api.read).not.toHaveBeenCalled()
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
