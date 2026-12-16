import type { ImageRef } from '../product-workflows/client'
import type { BannerAction, EffectiveService } from './services'
import type { HomeEntryDisplay } from './home-entries'
export type HomePopupStyle = 'text' | 'poster' | 'qrcode'
export type HomePopupStrategy = 'always' | 'daily' | 'interval' | 'once' | 'manual'
export type HomePopupEntry = 'auto' | 'announcement' | 'school_group'

export interface HomePopupStatistics {
  id: string
  started_at: string | null
  items: { publication: number; school_id: string; entry: HomePopupEntry; event_type: HomePopupEvent['event_type']; total: number }[]
}

export interface HomePopupConfiguration {
  style: HomePopupStyle
  title: string
  content: string
  image_asset_id: string | null
  alt: string
  action_label: string
  action: BannerAction
  priority: number
  sort_order: number
  starts_at: string | null
  ends_at: string | null
  strategy: HomePopupStrategy
  interval_days: number
}

export interface HomePopupRecord {
  id: string
  school_id: string | null
  revision: number
  active: boolean
  publication: number | null
  needs_repair: boolean
  configuration: HomePopupConfiguration | null
  draft: HomePopupConfiguration | null
}

export interface HomePopupCandidate extends Omit<HomePopupConfiguration, 'image_asset_id'> {
  id: string
  school_id: string | null
  publication: number
  reminder: number
  image_url: string | null
  action_available: boolean
}

export interface HomePopupPreview {
  id: string
  at: string
  items: HomePopupCandidate[]
  excluded: { id: string; title: string; reason: string }[]
}

export interface HomePopupEvent {
  event_id: string
  resource_id: string
  publication: number
  attempt_id: string
  entry: HomePopupEntry
  event_type: 'view' | 'action_click' | 'close' | 'asset_failure'
}
export type Module = 'group-qrcodes' | 'home-banners'
export type FeedbackType = 'product_suggestion' | 'bug_report' | 'other'
export interface OperationInput {
  revision: number
  title: string
  content: string
  image_ref: ImageRef
  action: BannerAction
  active: boolean
  sort_order: number
  starts_at: string | null
  ends_at: string | null
  popup_strategy: 'always' | 'daily' | 'interval'
  popup_interval_days: number
}
export interface OperationResource extends OperationInput {
  id: string
  school_id: string | null
  school_name: string
  kind: 'qrcode' | 'banner'
  image_url: string | null
  views: number
  clicks: number
  action_available?: boolean
  needs_repair?: boolean
}
export interface CustomerInput {
  revision: number
  enabled: boolean
  business_asset_id: string | null
  join_asset_id: string | null
  service_asset_id: string | null
  fallback_asset_id: string | null
  note: string
}
export interface CustomerConfig extends CustomerInput {
  id: string
}
export interface FeedbackInput {
  feedback_type: FeedbackType
  content: string
  contact: string
  images: string[]
  submission_key: string
}
export interface Feedback {
  id: string
  school_id: string
  account_id: string
  reporter_name: string
  school_name: string
  feedback_type: FeedbackType
  content: string
  contact: string
  images: string[]
  state: 'open' | 'resolved' | 'dismissed'
  submitted_ip: string | null
  revision: number
  created_at: string
  updated_at: string
}
export interface Display {
  id: string
  server_time: string
  home_entries: HomeEntryDisplay
  qrcode: OperationResource | null
  home_popups?: HomePopupCandidate[]
  banners: OperationResource[]
  shortcuts: EffectiveService[]
  config_token: string
  customer: {
    enabled: boolean
    contact_sources?: Record<'service' | 'join' | 'business', 'dedicated' | 'fallback' | 'unavailable'>
    note?: string
    business?: string | null
    join?: string | null
    service?: string | null
  }
}
export interface Filters {
  page?: number
  size?: number
  search?: string
  status?: string
  strategy?: string
  action?: string
  feedback_type?: string
  contact?: string
  user?: string
  starts_at?: string
  ends_at?: string
  defaults?: boolean
}

/** Applies per school/platform configuration; effective school display also caps at 9. */
export const MAX_HOME_BANNERS = 9
export const HOME_BANNER_RATIO = 3
export const HOME_BANNER_INTERVAL = 4000
export const HOME_BANNER_DURATION = 400
export const HOME_BANNER_HINT = '首页广告横幅比例 3:1，推荐 1500×500 px，建议不超过 500 KiB，上传文件最大 5 MiB（实际以上传服务限制为准）。图片会完整显示；比例不符时可能留白。支持最多 9 条广告，多个广告自动轮播，用户可左右滑动，点击图片查看大图。'

export function homeBannerWarnings(image: { width?: number; height?: number; size_bytes?: number }) {
  const warnings: string[] = []
  if (image.width && image.height) {
    if (Math.abs(image.width / image.height - HOME_BANNER_RATIO) / HOME_BANNER_RATIO > 0.02) warnings.push(`当前 ${image.width}×${image.height}，推荐 1500×500；首页完整显示，可能留白`)
    if (image.width < 900 || image.height < 300) warnings.push('图片尺寸偏小，放大后可能不清晰，建议使用 1500×500 px')
  } else warnings.push('素材尺寸信息不足，请通过预览确认展示效果')
  if (image.size_bytes && image.size_bytes > 500 * 1024) warnings.push('图片超过建议的 500 KiB，弱网下加载可能较慢')
  return warnings
}
