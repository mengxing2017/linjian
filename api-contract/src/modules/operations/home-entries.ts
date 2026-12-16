export type IconTone = 'scarlet' | 'amber' | 'jade' | 'cyan' | 'blue' | 'plum' | 'rose' | 'slate'

export interface IconVisual {
  version: number
  asset_key: string
  tone: IconTone
}

export type HomeEntryAction =
  | { kind: 'image'; asset_id: string | null; description: string }
  | { kind: 'internal_page'; page: 'feed' | 'post'; object_id: string | null }
  | { kind: 'mini_program'; short_link: string }

export interface HomeEntryInput {
  id: string
  title: string
  icon_key: string
  icon_tone?: IconTone | null
  promoted: boolean
  active: boolean
  starts_at: string | null
  ends_at: string | null
  action: HomeEntryAction
}

export interface HomeEntryCarousel { autoplay: boolean; interval_seconds: number }
export interface HomeEntryConfig { revision: number; carousel: HomeEntryCarousel; items: HomeEntryInput[] }
export type HomeEntryDisplayStatus = 'not_displayed' | 'scheduled' | 'displaying' | 'unavailable' | 'ended'
export interface HomeEntryManagement {
  id: string
  server_time: string
  config: HomeEntryConfig
  display_statuses: Record<string, HomeEntryDisplayStatus>
}
export interface HomeEntryIcon { key: string; label: string; group: string; svg_path: string; icon_visual?: IconVisual }

export type HomeEntryDisplayAction =
  | { kind: 'image'; description: string; image_url: string | null }
  | { kind: 'internal_page'; page: 'post'; object_id: string }
  | { kind: 'mini_program'; target_title: string }

export interface HomeEntryDisplayItem extends Pick<HomeEntryInput, 'id' | 'title' | 'icon_key' | 'promoted' | 'ends_at'> {
  icon_visual?: IconVisual
  action: HomeEntryDisplayAction
}
export interface HomeEntryDisplay { id: string; revision: number; carousel: HomeEntryCarousel; items: HomeEntryDisplayItem[] }
export interface HomeEntryResolved { id: string; action: { kind: 'mini_program'; target_title: string; short_link: string } }
