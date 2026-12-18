import { defaultAvatarKey } from '../shared/default-avatar-path'

// Public endpoints must work even when a saved account cannot renew. Match the
// pathname exactly so query parameters cannot turn a public read into a waiter.
const publicPaths = new Set([
  '/api/v1/site-settings',
  '/api/v1/site-branding/logo',
  '/api/v1/site-branding/miniapp-login-background',
  '/api/v1/legal-documents',
  '/api/v1/legal-documents/user_agreement',
  '/api/v1/legal-documents/privacy_policy',
  '/api/v1/onboarding/schools',
  '/api/v1/onboarding/school-recommendations',
  '/api/v1/auth/miniapp/refresh',
  '/api/v1/auth/miniapp/logout',
  '/api/v1/auth/miniapp/reauthenticate',
  '/api/v1/auth/miniapp/onboarding',
  '/api/v1/auth/miniapp/onboarding/status',
  '/api/v1/auth/miniapp/onboarding/confirm',
  '/api/v1/auth/miniapp/onboarding/complete',
  '/api/v1/auth/miniapp/onboarding/cancel',
  '/api/v1/auth/miniapp/onboarding/avatar-assets',
  '/api/v1/auth/miniapp/account-cancellations/status',
])

export function requiresSession(path: string) {
  const pathname = path.split('?')[0]
  return !defaultAvatarKey(path) && !publicPaths.has(pathname) && !/^\/api\/v1\/site-branding\/logos\/[a-f0-9]{64}\/(?:miniapp|web|web-large)\.png$/.test(pathname)
}
