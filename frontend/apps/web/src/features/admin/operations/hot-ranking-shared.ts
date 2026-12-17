import { formatAdminDateTime } from '../../../shared/format-date'
import type { HotRankingPeriod, HotRankingRecommendation } from './api'

export const periodOptions: { value: HotRankingPeriod; label: string }[] = [
  { value: 'week', label: '周榜' },
  { value: 'month', label: '月榜' },
]

export const hotRankingKey = (school: string) => ['linjian', 'hot-ranking', school] as const

export function toBeijingInput(value: string) {
  return formatAdminDateTime(value).slice(0, 16).replace(' ', 'T')
}

export function fromBeijingInput(value: string) {
  const timestamp = Date.parse(`${value}+08:00`)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined
}

export function editableRecommendation(item: HotRankingRecommendation) {
  return item.status === 'active' || item.status === 'scheduled'
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请重试'
}

export function isVersionConflict(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'status' in error && error.status === 409
    && (!('code' in error) || error.code === 'conflict'))
}
