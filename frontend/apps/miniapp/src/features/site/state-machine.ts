import { shallowRef } from 'vue'
import type { PublicSiteSettings } from './api'

export const SITE_STORAGE_KEY = 'linjian.site-settings.v2'
export const DEFAULT_SITE_LOGO = '/static/branding/linjian-logo-128.png'
const TTL = 60_000
const stringFields = ['site_name', 'logo_url', 'miniapp_login_background_url', 'title_subtitle', 'login_intro', 'icp_number', 'police_number', 'police_url', 'copyright_owner', 'copyright_years', 'copyright_notice'] as const
const imageFields = ['miniapp_logo_url', 'web_logo_url', 'web_logo_large_url'] as const

export function validSettings(value: unknown): value is PublicSiteSettings {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (!Number.isSafeInteger(record.revision) || Number(record.revision) < 0) return false
  if (!stringFields.every(field => record[field] === null || typeof record[field] === 'string')) return false
  if (!imageFields.every(field => record[field] === undefined || record[field] === null || typeof record[field] === 'string')) return false
  if (record.miniapp_logo_url && !/^\/api\/v1\/site-branding\/logos\/[a-f0-9]{64}\/miniapp\.png$/.test(String(record.miniapp_logo_url))) return false
  return !record.miniapp_login_background_url || /^\/api\/v1\/site-branding\/miniapp-login-background\?v=\d+$/.test(String(record.miniapp_login_background_url))
}

interface Dependencies {
  origin: () => string
  read: () => unknown
  write: (value: unknown) => void
  fetch: () => Promise<PublicSiteSettings>
  now?: () => number
}

export function createSiteState(dependencies: Dependencies) {
  const settings = shallowRef<PublicSiteSettings>()
  const now = dependencies.now ?? Date.now
  let lastSuccess: number | undefined
  let retryAt = 0
  let failures = 0
  let pending: Promise<void> | undefined
  let restored = false
  function restore() {
    if (restored) return
    restored = true
    try {
      const value = dependencies.read() as { schema?: unknown; origin?: unknown; settings?: unknown; checkedAt?: unknown } | undefined
      if (value?.schema !== 2 || !dependencies.origin() || value.origin !== dependencies.origin() || !validSettings(value.settings)) return
      settings.value = value.settings
      if (typeof value.checkedAt === 'number' && Number.isFinite(value.checkedAt) && value.checkedAt >= 0 && value.checkedAt <= now()) lastSuccess = value.checkedAt
    } catch { return }
  }
  function refresh() {
    restore()
    if (pending) return pending
    const age = lastSuccess === undefined ? undefined : now() - lastSuccess
    if ((age !== undefined && age >= 0 && age < TTL) || now() < retryAt) return Promise.resolve()
    pending = Promise.resolve().then(dependencies.fetch).then(value => {
      if (!validSettings(value)) throw new Error('站点配置无效')
      if (!settings.value || value.revision >= settings.value.revision) settings.value = value
      lastSuccess = now()
      failures = 0
      retryAt = 0
      try { dependencies.write({ schema: 2, origin: dependencies.origin(), settings: settings.value, checkedAt: lastSuccess }) } catch { return }
    }).catch(() => {
      retryAt = now() + Math.min(60_000, 5_000 * 2 ** Math.min(failures++, 4))
    }).finally(() => { pending = undefined })
    return pending
  }
  return { settings, restore, refresh }
}
