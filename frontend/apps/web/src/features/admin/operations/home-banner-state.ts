import type { OperationResource } from './api'
import { parseDate } from '../../../shared/format-date'

type BannerTiming = Pick<OperationResource, 'active' | 'starts_at' | 'ends_at' | 'needs_repair'>
const instant = (value?: string | null) => parseDate(value)?.getTime() ?? NaN

export function bannerTiming(banner: BannerTiming, now: number) {
  if (!banner.active) return '已隐藏'
  if (instant(banner.ends_at) <= now) return '已到期'
  if (instant(banner.starts_at) > now) return '待开始'
  return banner.needs_repair ? null : '时段内'
}

export function nextBannerBoundary(banners: BannerTiming[], now: number) {
  return Math.min(Infinity, ...banners.flatMap(banner => banner.active
    ? [banner.starts_at, banner.ends_at].map(instant).filter(time => time > now)
    : []))
}

export function bannerLocalTime(value?: string | null) {
  const date = parseDate(value)
  return date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
}

export function isBannerConflict(failure: unknown) {
  return !!failure && typeof failure === 'object' && 'status' in failure && failure.status === 409
}
