import type { Cancellation, Client } from '../../http/client'
import { schoolPath } from '../schools/path'
import type { HotPostSummary, HotRankingPeriod } from './hot-posts'

export interface HotRankingSettings {
  week_enabled: boolean
  month_enabled: boolean
  week_limit: number
  month_limit: number
  default_period: HotRankingPeriod | null
  revision: number
}

export type HotRankingStatus = 'scheduled' | 'active' | 'expired' | 'withdrawn' | 'invalidated'

export interface HotRankingRecommendationInput {
  period: HotRankingPeriod
  post_id: string
  starts_at?: string
  ends_at: string
  priority: number
  reason: string
  revision?: number
}

export interface HotRankingRecommendation extends HotRankingRecommendationInput {
  id: string
  school_id: string
  starts_at: string
  revision: number
  status: HotRankingStatus
  termination: 'withdrawn' | 'post_unavailable' | null
  terminated_at: string | null
  post_excerpt?: string | null
}

export interface HotRankingPreviewInput {
  period: HotRankingPeriod
  at?: string
  settings?: HotRankingSettings
  recommendation?: HotRankingRecommendationInput
  recommendation_id?: string
}

export interface HotRankingPreview {
  period: HotRankingPeriod
  at: string
  observed_at: string
  items: Array<HotPostSummary & { recommended: boolean }>
  conflicts: string[]
  available_slots: number
  position: number | null
}

export interface HotRankingCandidate {
  id: string
  title: string
  eligible: boolean
  reason: 'post_unavailable' | null
}

export function createHotRankingAdminClient(client: Client) {
  const path = (school: string, suffix: string) => `${schoolPath(school)}/hot-ranking/${suffix}`
  return {
    settings: (school: string, signal?: Cancellation) => client.requestResource<HotRankingSettings>(path(school, 'settings'), 'GET', undefined, signal),
    saveSettings: (school: string, input: HotRankingSettings, signal?: Cancellation) => {
      const { week_enabled, month_enabled, week_limit, month_limit, default_period, revision } = input
      return client.requestResource<HotRankingSettings>(path(school, 'settings'), 'PATCH', { week_enabled, month_enabled, week_limit, month_limit, default_period, revision }, signal)
    },
    recommendations: (school: string, period: HotRankingPeriod, page: number, status?: HotRankingStatus, signal?: Cancellation) =>
      client.requestCollection<HotRankingRecommendation>(path(school, `recommendations?period=${period}&page=${page}${status ? `&status=${status}` : ''}`), signal),
    saveRecommendation: (school: string, input: HotRankingRecommendationInput, id?: string, signal?: Cancellation) =>
      client.requestResource<HotRankingRecommendation>(path(school, `recommendations${id ? `/${encodeURIComponent(id)}` : ''}`), id ? 'PATCH' : 'POST', input, signal),
    withdraw: (school: string, id: string, revision: number, signal?: Cancellation) =>
      client.requestResource<HotRankingRecommendation>(path(school, `recommendations/${encodeURIComponent(id)}/withdraw`), 'POST', { revision }, signal),
    preview: (school: string, period: HotRankingPeriod, at?: string, signal?: Cancellation) =>
      client.requestResource<HotRankingPreview>(path(school, `preview?period=${period}${at ? `&at=${encodeURIComponent(at)}` : ''}`), 'GET', undefined, signal),
    previewDraft: (school: string, input: HotRankingPreviewInput, signal?: Cancellation) =>
      client.requestResource<HotRankingPreview>(path(school, 'preview'), 'POST', input, signal),
    candidates: (school: string, search: string, signal?: Cancellation) =>
      client.requestCollection<HotRankingCandidate>(path(school, `candidates?search=${encodeURIComponent(search)}`), signal),
  }
}
