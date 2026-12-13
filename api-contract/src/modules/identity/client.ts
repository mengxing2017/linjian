import type { Client } from '../../http/client'
import type { Cancellation } from '../../http/client'
import type { AdminLoginCaptcha } from './types'
import type { CancellationChallenge, CancellationInput, CancellationReceipt, RegistrationBlock } from './types'
import type { CancellationReview, CancellationReviewFilters, RegistrationBlockFilters, RevokeRegistrationBlockInput } from './types'
import type { Session, OnboardingResult, OnboardingInput, OnboardingSchool, MiniappCredentials } from './types'

function governanceQuery(page: number, filters: RegistrationBlockFilters | CancellationReviewFilters) {
  return [`page=${page}`, ...Object.entries(filters).flatMap(([key, value]) =>
    value === undefined ? [] : [`${encodeURIComponent(key)}=${encodeURIComponent(value)}`],
  )].join('&')
}

export function createIdentityClient(client: Client) {
  return {
    adminLoginCaptcha: (signal?: Cancellation) => client.requestResource<AdminLoginCaptcha>('/api/v1/auth/admin-login-captchas', 'POST', {}, signal),
    cancellationReviews: (page = 1, filters: CancellationReviewFilters = {}, signal?: Cancellation) =>
      client.requestResource<CancellationReview[]>(`/api/v1/account-cancellations?${governanceQuery(page, filters)}`, 'GET', undefined, signal),
    /** Requires a current miniapp session; code must identify that same account. */
    cancellationChallenge: (code: string) => client.requestResource<CancellationChallenge>('/api/v1/auth/miniapp/cancellation-challenges', 'POST', { code }),
    /** Requires a current miniapp session and a challenge owned by that account. */
    cancelAccount: (input: CancellationInput) => client.requestResource<CancellationReceipt>('/api/v1/auth/miniapp/account-cancellations', 'POST', input),
    /** Read-only recovery after cancellation revoked the session; capability stays in the body. */
    cancellationStatus: (challenge: string) => client.requestResource<CancellationReceipt>('/api/v1/auth/miniapp/account-cancellations/status', 'POST', { challenge }),
    registrationBlocks: (page = 1, filters: RegistrationBlockFilters = {}, signal?: Cancellation) =>
      client.requestResource<RegistrationBlock[]>(`/api/v1/miniapp-registration-blocks?${governanceQuery(page, filters)}`, 'GET', undefined, signal),
    createRegistrationBlock: (account_id: string, reason: string, admin_password: string) => client.requestResource<{ id: string; status: 'active' }>('/api/v1/miniapp-registration-blocks', 'POST', { account_id, reason, admin_password, confirmation_text: '确认禁止注册' }),
    revokeRegistrationBlock: (id: string, input: RevokeRegistrationBlockInput) => client.requestResource<null>(`/api/v1/miniapp-registration-blocks/${encodeURIComponent(id)}/revoke`, 'POST', input),
    reauthenticateMiniapp: (refresh_token: string, request_key: string, code: string, signal?: Cancellation) => client.requestResource<MiniappCredentials>('/api/v1/auth/miniapp/reauthenticate', 'POST', { refresh_token, request_key, code }, signal),
    refreshMiniapp: (refresh_token: string, request_key: string, signal?: Cancellation) => client.requestResource<MiniappCredentials>('/api/v1/auth/miniapp/refresh', 'POST', { refresh_token, request_key }, signal),
    logoutMiniapp: (refresh_token: string) => client.requestResource<null>('/api/v1/auth/miniapp/logout', 'POST', { refresh_token }),
    uploadOnboardingAvatar: (ticket: string, bytes: ArrayBuffer, requestKey: string) =>
      client.requestResource<{ id: string; url: string }>(
        '/api/v1/auth/miniapp/onboarding/avatar-assets', 'POST', bytes, undefined,
        { 'X-Linjian-Onboarding-Ticket': ticket, 'Idempotency-Key': requestKey },
      ),
    startOnboarding: (code: string) => client.requestResource<OnboardingResult>('/api/v1/auth/miniapp/onboarding', 'POST', { code }),
    onboarding: (action: 'status' | 'confirm' | 'complete', input: OnboardingInput) => client.requestResource<OnboardingResult>(`/api/v1/auth/miniapp/onboarding/${action}`, 'POST', input),
    cancelOnboarding: (ticket: string) => client.requestResource<{ state: 'cancelled' }>('/api/v1/auth/miniapp/onboarding/cancel', 'POST', { ticket }),
    onboardingSchools: (query = '', page = 1) => client.requestResource<OnboardingSchool[]>(`/api/v1/onboarding/schools?query=${encodeURIComponent(query)}&page=${page}`),
    session: () => client.requestResource<Session>('/api/v1/auth/session'),
    logout: () => client.requestResource<null>('/api/v1/auth/session', 'DELETE'),
    profile: (display_name: string) =>
      client.requestResource<{ id: string; display_name: string }>('/api/v1/profile', 'PUT', {
        display_name,
      }),
  }
}
