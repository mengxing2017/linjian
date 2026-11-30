import type { User } from '../business/types'
import type { LegalSummary, LegalDocumentKind } from '../legal-documents/types'
export type { Session, User } from '../business/types'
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
export interface OnboardingProgress {
  id: string
  state: 'consent_required' | 'school_required'
  ticket: string
  expires_at: string
  documents: LegalSummary[]
  accepted: LegalAcceptance[]
  first_login: boolean
  school_id: string | null
}
export interface OnboardingReady extends MiniappCredentials { state: 'ready' }
export type OnboardingResult = OnboardingProgress | OnboardingReady
export interface OnboardingInput { ticket: string; acceptances?: LegalAcceptance[]; school_id?: string; request_key?: string }
