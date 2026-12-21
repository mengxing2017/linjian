import type { User } from '../business/types'
import type { LegalSummary, LegalDocumentKind } from '../legal-documents/types'
export type { Session, User } from '../business/types'
export interface AdminLoginInput {
  username: string
  password: string
  captcha_id: string
  captcha_code: string
}
export interface AdminLoginCaptcha {
  id: string
  image_data_url: string
  expires_at: string
}
export interface MiniappCredentials {
  id: string
  user: User
  access_token: string
  access_expires_at: string
  refresh_token: string
  refresh_idle_expires_at: string
  family_expires_at: string
  family_id: string
}
export interface LegalAcceptance { kind: LegalDocumentKind; revision: number }
export interface OnboardingSchool { id: string; name: string; short_name: string; province: string; city: string }
export type RegistrationAvatar = { kind: 'default' } | { kind: 'uploaded'; asset_id: string }
export interface RegistrationProfile { nickname: string; avatar: RegistrationAvatar }
export interface OnboardingProgress {
  id: string
  state: 'consent_required' | 'school_required'
  ticket: string
  expires_at: string
  documents: LegalSummary[]
  accepted: LegalAcceptance[]
  first_login: boolean
  registration_profile?: { default_avatar_url: string; suggested_nickname?: string; nickname_required: boolean; upload_allowed: boolean } | null
  school_id: string | null
}
export interface OnboardingReady extends MiniappCredentials { state: 'ready' }
export type OnboardingResult = OnboardingProgress | OnboardingReady
export interface OnboardingInput { ticket: string; acceptances?: LegalAcceptance[]; school_id?: string; request_key?: string; profile?: RegistrationProfile }
export interface CancellationChallenge {
  challenge: string
  notice_version: string
  expires_in: number
}
export interface CancellationInput {
  challenge: string
  request_key: string
  confirmation_text: string
  notice_version: string
}
export interface CancellationReceipt {
  id: string
  state: 'closing' | 'cancelled'
  phase: 'processing' | 'manual_review' | 'completed'
  created_at: string
  completed_at: string | null
}
export interface RegistrationBlock {
  id: string
  origin: 'account_ban' | 'platform' | 'timed_account_ban'
  status: 'active' | 'revoked' | 'expired'
  expires_at?: string | null
  reason: string
  created_at: string
  revoked_at: string | null
  revision: number
  subject?: GovernanceSubject
}
export interface CancellationReview extends CancellationReceipt {
  subject?: GovernanceSubject
  attempts: number
  next_retry_at: string
  last_error_code: string | null
  post_count: number
  comment_count: number
  source_events: string[]
}

export interface GovernanceSubject {
  account_id: string | null
  lifecycle: 'active' | 'closing' | 'cancelled' | 'unresolved'
  nickname: string | null
  school_name: string | null
  account_status: 'normal' | 'banned' | null
}

type GovernanceLookup = { record_id?: never; account_id?: never; nickname?: never }
  | { record_id: string; account_id?: never; nickname?: never }
  | { account_id: string; record_id?: never; nickname?: never }

export type RegistrationBlockFilters = (GovernanceLookup | { nickname: string; record_id?: never; account_id?: never })
  & { status?: RegistrationBlock['status'] }

export type CancellationReviewFilters = GovernanceLookup & { phase?: CancellationReceipt['phase'] }

export interface RevokeRegistrationBlockInput {
  revision: number
  reason: string
  admin_password: string
  expected_source_account_id: string
  evidence_ref: string
}
