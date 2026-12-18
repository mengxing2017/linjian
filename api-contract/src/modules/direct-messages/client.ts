import type { Client, Cancellation } from '../../http/client'
import { decodeResource, invalidDocument } from '../../http/protocol'
import type { Agent, Conversation, CursorPage, DirectMessage, DirectMessageReport, DirectMessageSummary, MessageDraft, OfficialContact, Relationship, RelationshipKind, Timeline } from './types'
import type { DirectMessageAvailability, DirectMessageModerator, DirectMessageModeratorStatus, DirectMessageSettings, DirectMessageSettingsChange, ModerationConversation, ModerationFilter, ModerationTimeline } from './types'

const root = '/api/v1/miniapp/direct-message-conversations'
const officialRoot = '/api/v1/platform/official-direct-message-conversations'
const settingsPath = '/api/v1/platform/direct-message-settings'
const moderatorsPath = '/api/v1/platform/direct-message-moderators'
const moderatorPath = (account: string) => `${moderatorsPath}/${part(account)}`
const moderationPath = (school?: string) => `/api/v1/${school ? `schools/${part(school)}` : 'platform'}/direct-message-moderation/conversations`
const part = encodeURIComponent
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const natural = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const id = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const nullableString = (value: unknown) => value === null || typeof value === 'string'
function readAvailability<T extends DirectMessageAvailability>(value: T): T {
  if (!object(value) || !id(value.id) || typeof value.enabled !== 'boolean' || !natural(value.revision)) return invalidDocument()
  return value
}
function readSettings(value: DirectMessageSettings): DirectMessageSettings {
  if (!object(value) || typeof value.changed_at !== 'string' || typeof value.include_prior_history !== 'boolean') return invalidDocument()
  return readAvailability(value)
}
function readModerator(value: unknown): DirectMessageModerator {
  if (!object(value) || !id(value.id) || typeof value.username !== 'string' || !value.username.trim() || typeof value.display_name !== 'string' || typeof value.can_view !== 'boolean') return invalidDocument()
  return value as unknown as DirectMessageModerator
}
function validModerationParticipants(value: unknown) {
  return value === undefined || (Array.isArray(value) && value.length === 2 && value.every(participant =>
    object(participant) && id(participant.principal_id) && typeof participant.nickname === 'string' &&
    nullableString(participant.avatar_url) && (participant.kind === 'account' || participant.kind === 'official')))
}
function readModerationConversation(value: unknown): ModerationConversation {
  if (!object(value) || !id(value.id) || !id(value.low_account_id) || typeof value.updated_at !== 'string') return invalidDocument()
  if (value.kind === 'peer' ? !id(value.school_id) || !id(value.high_account_id) : value.kind !== 'official' || value.school_id !== null || value.high_account_id !== null) return invalidDocument()
  if ((value.school_name !== undefined && !nullableString(value.school_name)) || !validModerationParticipants(value.participants)) return invalidDocument()
  return value as unknown as ModerationConversation
}
function readModerationTimeline(value: ModerationTimeline): ModerationTimeline {
  if (!object(value) || !id(value.id) || !id(value.review_id) || !Array.isArray(value.messages) || (value.next_before_seq !== null && (!natural(value.next_before_seq) || value.next_before_seq === 0))) return invalidDocument()
  if (value.messages.some(message => !object(message) || !id(message.id) || !id(message.sender_principal_id) || !natural(message.seq) || message.seq === 0 || !nullableString(message.text) || typeof message.created_at !== 'string')) return invalidDocument()
  if (!validModerationParticipants(value.participants)) return invalidDocument()
  return value
}
export function normalizeMessageText(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
  if (!normalized || Array.from(normalized).length > 1000 || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ud800-\udfff]/u.test(normalized)) throw new Error('私信须为 1–1000 个 Unicode 码点的纯文字')
  return normalized
}
export function readRelationship(value: unknown): Relationship {
  if (!object(value) || !id(value.id) || !id(value.school_id) || typeof value.nickname !== 'string' || !nullableString(value.avatar_url) || !nullableString(value.message_disabled_reason) || ['following', 'followed_by', 'is_mutual', 'blocked_by_me', 'can_message'].some(key => typeof value[key] !== 'boolean') || value.is_mutual !== (value.following && value.followed_by)) return invalidDocument()
  return value as unknown as Relationship
}
export function readConversation(value: unknown): Conversation {
  if (!object(value) || !id(value.id) || !id(value.target_account_id) || !['peer', 'official'].includes(String(value.kind)) || value.official !== (value.kind === 'official') || (value.kind === 'peer' ? !id(value.school_id) : !nullableString(value.school_id)) || typeof value.nickname !== 'string' || !nullableString(value.avatar_url) || typeof value.muted !== 'boolean' || typeof value.can_message !== 'boolean' || !nullableString(value.message_disabled_reason) || !natural(value.last_seq) || !natural(value.last_read_seq) || !natural(value.unread_count) || typeof value.updated_at !== 'string') return invalidDocument()
  return value as unknown as Conversation
}
export function readMessage(value: unknown): DirectMessage {
  if (!object(value) || !id(value.id) || !id(value.conversation_id) || !id(value.sender_principal_id) || !id(value.client_message_id) || !natural(value.seq) || value.seq === 0 || !nullableString(value.text) || typeof value.created_at !== 'string') return invalidDocument()
  return value as unknown as DirectMessage
}
function query(values: Record<string, string | number | boolean | undefined>) {
  const pairs = Object.entries(values).filter(([, value]) => value !== undefined)
  return pairs.length ? `?${pairs.map(([key, value]) => `${part(key)}=${part(String(value))}`).join('&')}` : ''
}
export function createDirectMessagesClient(client: Client) {
  async function page<Item>(path: string, type: string, read: (value: unknown) => Item, signal?: Cancellation): Promise<CursorPage<Item>> {
    const document = await client.requestDocument(path, 'GET', undefined, signal)
    if (!Array.isArray(document.data) || !document.meta || !nullableString(document.meta.next_cursor)) return invalidDocument()
    return { items: document.data.map(resource => {
      if (resource.type !== type) return invalidDocument()
      return read(decodeResource(resource))
    }), next_cursor: document.meta.next_cursor as string | null }
  }
  async function timeline(path: string, options: { before?: number; after?: number } = {}, signal?: Cancellation): Promise<Timeline> {
    if (options.before !== undefined && options.after !== undefined) throw new Error('消息游标不能同时提供')
    const value = await client.requestResource<Timeline>(path + query({ 'page[before_seq]': options.before, 'page[after_seq]': options.after }), 'GET', undefined, signal)
    if (!object(value) || !Array.isArray(value.items) || typeof value.has_more !== 'boolean') return invalidDocument()
    return { ...value, conversation: readConversation(value.conversation), items: value.items.map(readMessage) }
  }
  const send = async (path: string, draft: MessageDraft) => readMessage(await client.requestResource(path, 'POST', { ...draft, text: normalizeMessageText(draft.text) }))
  return {
    availability: async (signal?: Cancellation) => readAvailability(await client.requestResource<DirectMessageAvailability>('/api/v1/miniapp/direct-message-availability', 'GET', undefined, signal)),
    settings: async (signal?: Cancellation) => readSettings(await client.requestResource<DirectMessageSettings>(settingsPath, 'GET', undefined, signal)),
    setSettings: async (value: DirectMessageSettingsChange) => readSettings(await client.requestResource<DirectMessageSettings>(settingsPath, 'PUT', value)),
    moderators: (filter: { search?: string; status?: DirectMessageModeratorStatus } = {}, after?: string, signal?: Cancellation) =>
      page(moderatorsPath + query({ search: filter.search, 'filter[status]': filter.status, 'page[after]': after }), 'direct-message-moderators', readModerator, signal),
    moderator: (account: string, signal?: Cancellation) => client.requestResource<{ id: string; can_view: boolean }>(moderatorPath(account), 'GET', undefined, signal),
    setModerator: (account: string, can_view: boolean) => client.requestResource<{ id: string; can_view: boolean }>(moderatorPath(account), 'PUT', { can_view }),
    moderationList: (school: string | undefined, filters: ModerationFilter, after?: string, signal?: Cancellation) => page(moderationPath(school) + query({ ...filters, 'page[after]': after }), 'direct-message-moderation-conversations', readModerationConversation, signal),
    moderationView: async (school: string | undefined, conversation: string, input: { reason: string } | { review_id: string; before_seq: number }, signal?: Cancellation) => readModerationTimeline(await client.requestResource<ModerationTimeline>(`${moderationPath(school)}/${part(conversation)}/view`, 'POST', input, signal)),
    relationships: (school: string, kind: RelationshipKind, search = '', after?: string) => page(`/api/v1/schools/${part(school)}/relationships${query({ 'filter[kind]': kind, search, 'page[after]': after })}`, 'direct-message-relationships', readRelationship),
    relationship: async (school: string, target: string) => readRelationship(await client.requestResource(`/api/v1/schools/${part(school)}/relationships/${part(target)}`)),
    create: async (target: string) => readConversation(await client.requestResource(root, 'POST', { target_account_id: target })),
    list: (after?: string, signal?: Cancellation) => page(root + query({ 'page[after]': after }), 'direct-message-conversations', readConversation, signal),
    messages: (conversation: string, options?: { before?: number; after?: number }, signal?: Cancellation) => timeline(`${root}/${part(conversation)}/messages`, options, signal),
    send: (conversation: string, draft: MessageDraft) => send(`${root}/${part(conversation)}/messages`, draft),
    read: (conversation: string, through: number) => client.requestResource(`${root}/${part(conversation)}/read`, 'POST', { through_seq: through }),
    preferences: (conversation: string, muted: boolean) => client.requestResource(`${root}/${part(conversation)}/preferences`, 'PUT', { muted }),
    summary: async (signal?: Cancellation) => {
      const value = await client.requestResource<DirectMessageSummary>('/api/v1/miniapp/direct-message-summary', 'GET', undefined, signal)
      if (!id(value.id) || !natural(value.unread_count) || !natural(value.reminder_count) || value.reminder_count > value.unread_count || typeof value.version !== 'string' || !/^[0-9a-f]{64}$/.test(value.version)) return invalidDocument()
      return value
    },
    block: async (school: string, target: string, blocked: boolean) => readRelationship(await client.requestResource(`/api/v1/schools/${part(school)}/direct-message-blocks/${part(target)}`, blocked ? 'PUT' : 'DELETE')),
    report: (message: string, reason: string) => client.requestResource<{ id: string; status: string }>('/api/v1/miniapp/direct-message-reports', 'POST', { message_id: message, reason }),
    officialList: (after?: string, search = '', unanswered = false, signal?: Cancellation) => page(officialRoot + query({ 'page[after]': after, search, unanswered }), 'direct-message-conversations', readConversation, signal),
    officialStart: (input: OfficialContact) => client.requestResource<{ id: string; message: DirectMessage }>(officialRoot, 'POST', { ...input, text: normalizeMessageText(input.text) }),
    officialMessages: (conversation: string, options?: { before?: number; after?: number }, signal?: Cancellation) => timeline(`${officialRoot}/${part(conversation)}/messages`, options, signal),
    officialSend: (conversation: string, draft: MessageDraft) => send(`${officialRoot}/${part(conversation)}/messages`, draft),
    officialRead: (conversation: string, through: number) => client.requestResource(`${officialRoot}/${part(conversation)}/read`, 'POST', { through_seq: through }),
    agent: (admin: string) => client.requestResource<Agent>(`/api/v1/platform/official-direct-message-agents/${part(admin)}`),
    setAgent: (admin: string, value: Omit<Agent, 'id'>) => client.requestResource<Agent>(`/api/v1/platform/official-direct-message-agents/${part(admin)}`, 'PUT', value),
    reports: async () => (await client.requestCollection<DirectMessageReport>('/api/v1/platform/direct-message-reports')).items,
    evidence: (report: string) => client.requestResource<DirectMessageReport>(`/api/v1/platform/direct-message-reports/${part(report)}`),
    resolve: (report: string, resolution: string) => client.requestResource(`/api/v1/platform/direct-message-reports/${part(report)}`, 'PUT', { resolution }),
  }
}
