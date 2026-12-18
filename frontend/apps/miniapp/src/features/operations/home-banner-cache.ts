import { MAX_HOME_BANNERS, type OperationResource } from './api'

const PREFIX = 'linjian:miniapp:home-banners:v1:'
const VERSION = 1

function validAction(action: unknown): action is OperationResource['action'] {
  if (!action || typeof action !== 'object') return false
  const value = action as { kind?: unknown; page?: unknown; object_id?: unknown }
  if (value.kind === 'none') return true
  if (value.kind !== 'internal_page' || (value.page !== 'feed' && value.page !== 'post')) return false
  return value.object_id === undefined || value.object_id === null || typeof value.object_id === 'string'
}

function validBanner(value: unknown): value is OperationResource {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && !!item.id &&
    typeof item.title === 'string' &&
    typeof item.active === 'boolean' &&
    (item.image_url === null || typeof item.image_url === 'string') &&
    [item.starts_at, item.ends_at].every(date => date == null || (typeof date === 'string' && Number.isFinite(Date.parse(date)))) &&
    validAction(item.action)
}

function sanitize(value: unknown): OperationResource[] {
  if (!value || typeof value !== 'object') return []
  const cached = value as { version?: unknown; banners?: unknown }
  if (cached.version !== VERSION || !Array.isArray(cached.banners)) return []
  return cached.banners.filter(validBanner).slice(0, MAX_HOME_BANNERS)
}

function key(school: string) { return `${PREFIX}${school}` }

export function isCurrentBanner(banner: OperationResource, now: number) {
  return banner.active && (!banner.starts_at || Date.parse(banner.starts_at) <= now) && (!banner.ends_at || Date.parse(banner.ends_at) > now)
}

export function readCachedBanners(school: string): OperationResource[] {
  try { return sanitize(uni.getStorageSync(key(school))) }
  catch { return [] }
}

export function writeCachedBanners(school: string, banners: OperationResource[]) {
  try { uni.setStorageSync(key(school), { version: VERSION, banners: sanitize({ version: VERSION, banners }) }) }
  catch { /* A cache write failure must not block the home page. */ }
}
