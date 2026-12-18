export interface Relationship {
  id: string
  nickname: string
  avatar_url: string | null
  school_id: string
  following: boolean
  followed_by: boolean
  is_mutual: boolean
  blocked_by_me: boolean
  can_message: boolean
  message_disabled_reason: string | null
}
export interface Conversation {
  id: string
  kind: 'peer' | 'official'
  school_id: string | null
  target_account_id: string
  nickname: string
  avatar_url: string | null
  official: boolean
  is_mutual?: boolean
  blocked_by_me?: boolean
  last_seq: number
  last_read_seq: number
  updated_at: string
  muted: boolean
  unread_count: number
  preview?: string | null
  can_message: boolean
  message_disabled_reason: string | null
  contact_reason?: string
  internal_basis?: string
}
export interface DirectMessage {
  id: string
  conversation_id: string
  seq: number
  sender_principal_id: string
  text: string | null
  client_message_id: string
  created_at: string
  operator_account_id?: string | null
  replayed?: boolean
}
export interface Timeline { id: string; conversation: Conversation; items: DirectMessage[]; has_more: boolean }
export interface DirectMessageSummary { id: string; unread_count: number; reminder_count: number; version: string }
export interface Agent { id: string; can_contact: boolean; can_review: boolean }
export interface DirectMessageReport { id: string; reason: string; status: 'open' | 'closed'; created_at: string; evidence?: DirectMessage[]; resolution?: string }
export interface CursorPage<Item> { items: Item[]; next_cursor: string | null }
export interface MessageDraft { text: string; client_message_id: string }
export type RelationshipKind = 'following' | 'followers' | 'mutual'
export interface OfficialContact extends MessageDraft { target_account_id: string; contact_reason: 'complaint' | 'content' | 'account'; internal_basis: string }
export interface DirectMessageAvailability {
  id: string
  enabled: boolean
  revision: number
}

export interface DirectMessageSettings extends DirectMessageAvailability {
  changed_at: string
  include_prior_history: boolean
}

export type DirectMessageSettingsChange = Pick<DirectMessageSettings, 'enabled' | 'revision'> & Partial<Pick<DirectMessageSettings, 'include_prior_history'>>

export type DirectMessageModeratorStatus = 'all' | 'granted' | 'ungranted'

export interface DirectMessageModerator {
  id: string
  username: string
  display_name: string
  can_view: boolean
}

export interface ModerationFilter {
  school_id?: string
  account_id?: string
  participant_keyword?: string
  kind?: 'peer' | 'official'
  updated_from?: string
  updated_to?: string
}

export interface ModerationParticipant {
  principal_id: string
  nickname: string
  avatar_url: string | null
  kind: 'account' | 'official'
}

export interface ModerationConversation {
  id: string
  school_id: string | null
  school_name?: string | null
  participants?: [ModerationParticipant, ModerationParticipant]
  kind: 'peer' | 'official'
  low_account_id: string
  high_account_id: string | null
  updated_at: string
}

export interface ModerationTimeline {
  id: string
  review_id: string
  participants?: [ModerationParticipant, ModerationParticipant]
  messages: Pick<DirectMessage, 'id' | 'seq' | 'sender_principal_id' | 'created_at' | 'text'>[]
  next_before_seq: number | null
}
