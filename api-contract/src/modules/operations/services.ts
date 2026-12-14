import type { Client, Cancellation } from '../../http/client'
import type { IconTone, IconVisual } from './home-entries'
export type BannerAction = { kind: 'none' } | { kind: 'internal_page'; page: 'feed' | 'post'; object_id?: string | null }
export type TargetAction = { kind: 'mini_program'; short_link: string } | { kind: 'copy_link'; url: string } | { kind: 'qr_code'; asset_id: string }
export interface TargetInput {
  action: Extract<TargetAction, { kind: 'mini_program' }>
}
export interface TargetVersion { version_number: number; content_digest: string; id: string; entry_id: string; revision: number; state: 'draft' | 'pending' | 'approved' | 'rejected' | 'withdrawn'; config: TargetInput; reviews: { id: string; actor_id: string; decision: string; reason: string; created_at: string }[] }
export type ShortcutAction = BannerAction | { kind: 'external'; config: TargetInput }
export type ShortcutIconName = string
export type ShortcutIcon = { kind: 'builtin'; name: ShortcutIconName }
export interface ServiceTagSummary { id: string; name: string; sort_order: number }
export interface ServiceTag extends ServiceTagSummary { archived: boolean; revision: number }
export type ServiceTagInput = Omit<ServiceTag, 'id'>
export interface ShortcutInput {
  category_tag_id?: string | null
  icon_tone?: IconTone | null
  revision: number; title: string; subtitle: string; badge: string; image_ref: ShortcutIcon; note: string | null
  action: ShortcutAction; active: boolean; featured: boolean; sort_order: number; starts_at: string | null; ends_at: string | null
}
export interface Shortcut extends ShortcutInput { id: string; school_id: string | null; versions: TargetVersion[]; target_version_id: string | null }
export interface EntityInputs {
  'home-shortcuts': ShortcutInput

}
export type ServiceEntity = keyof EntityInputs
export type EntityRecord<Entity extends ServiceEntity> = Entity extends 'home-shortcuts' ? Shortcut : EntityInputs[Entity] & { id: string; school_id?: string | null }
export type ExecutionAction = Exclude<TargetAction, { kind: 'qr_code' }> | { kind: 'qr_code'; image_url: string }
export interface EffectiveChannel { key: string; label: string; action: ExecutionAction }
export interface EffectiveService {
  icon_visual?: IconVisual
  category_tag?: ServiceTagSummary | null
  id: string; school_id: string | null; title: string; subtitle: string; badge: string; icon: ShortcutIconName
  featured: boolean; sort_order: number
  starts_at: string | null; ends_at: string | null; action: BannerAction | { kind: 'external'; version_id: string; channel: string }; destination: EffectiveChannel | null
  promoted: boolean
  disclosure: { provider: string } | null
  revision: number; override_revision: number; hidden_reason?: string | null; server_time?: string
}
export interface ServiceCatalog {
  id: string; server_time: string; token: string; featured: EffectiveService[]; items: EffectiveService[]
  has_more: boolean; preview: boolean
}
export interface ServiceFilters { page?: number; size?: number; search?: string }
export interface ManageSet<Entity extends ServiceEntity> { id: string; token: string; items: EntityRecord<Entity>[] }
export interface SchoolServiceVisibility { id: string; title: string; revision: number; visible: boolean; hidden_reason: string | null; can_change: boolean }
export interface OperationEvent { event_id: string; resource_id: string; event_type: 'view' | 'click'; display_cycle: string; occurred_at: string; channel: string | null; target_version_id: string | null; placement: 'home_banner' | 'home_shortcut' | 'more_services' | 'service_detail'; attempt_id: string | null }
export type ActionOutcome = 'api_success' | 'cancel' | 'fail' | 'copy_success' | 'qr_displayed' | 'webview_loaded' | 'webview_failed'
export interface OperationOutcome { event_id: string; click_id: string; outcome: ActionOutcome; occurred_at: string; attempt_id: string; stage: 'navigation_api' | 'clipboard_api' | 'qr_display' | 'webview_load' }
export interface OperationReportRow {
  school_id: string; day: string; resource_id: string; channel: string; target_version: string
  dimension_key: string
  dimensions: { title: string; kind: string; placement: string }; views: number; clicks: number; api_success: number; cancel: number; fail: number
  copy_success: number; qr_displayed: number; unreported: number; ctr: number | null
  webview_loaded: number; webview_failed: number; success_rate: number | null; cancel_rate: number | null; webview_load_rate: number | null
}
export interface ReportFilters { school_ids?: string[]; resource_id?: string; target_version_id?: string; placement?: string }
export interface OperationReport { id: string; report: { pagination: { page: number; size: number; total: number }; coverage: { available_from: string; requested_from: string; partial: boolean; notice: string }; starts_at: string; ends_at: string; timezone: string; notice: string; rows: OperationReportRow[]; summary: { views: number; clicks: number; ctr: number | null }; trends: { day: string; views: number; clicks: number; ctr: number | null }[] } }
export function serviceQuery(filters: ServiceFilters = {}) {
  return Object.entries(filters).filter(([, value]) => value !== undefined && value !== '').map(([key, value], index) => `${index ? '&' : '?'}${encodeURIComponent(key === 'page' ? 'page[number]' : key === 'size' ? 'page[size]' : key)}=${encodeURIComponent(String(value))}`).join('')
}
export function createServiceOperationsClient(client: Client) {
  const root = (school?: string) => school ? `/api/v1/schools/${encodeURIComponent(school)}` : '/api/v1/platform'
  const encoded = encodeURIComponent
  return {
    tags: (school?: string) => client.requestResource<{ id: string; items: ServiceTag[] }>(`${root(school)}/operation-service-tags`),
    saveTag: (input: ServiceTagInput, id?: string) => client.requestResource<ServiceTag>(`${root()}/operation-service-tags${id ? `/${encoded(id)}` : ''}`, id ? 'PATCH' : 'POST', input),
    icons: () => client.requestResource<{ id: string; items: { name: string; label: string; group: string; icon_visual?: IconVisual }[] }>('/api/v1/service-icons'),
    list: <Entity extends ServiceEntity>(school: string | undefined, entity: Entity, filters: ServiceFilters = {}, signal?: Cancellation) => client.requestResource<ManageSet<Entity>>(`${root(school)}/${entity}${serviceQuery(filters)}`, 'GET', undefined, signal),
    get: <Entity extends ServiceEntity>(school: string | undefined, entity: Entity, id: string) => client.requestResource<EntityRecord<Entity>>(`${root(school)}/${entity}/${encoded(id)}`),
    postOptions: (school: string, search: string, selected?: string | null) => client.requestResource<{ id: string; items: { id: string; title: string; display_label: string }[] }>(`${root(school)}/home-shortcuts/post-options?search=${encoded(search)}${selected ? `&selected=${encoded(selected)}` : ''}`),
    save: <Entity extends ServiceEntity>(school: string | undefined, entity: Entity, input: EntityInputs[Entity], id?: string) => client.requestResource<EntityRecord<Entity>>(`${root(school)}/${entity}${id ? `/${encoded(id)}` : ''}`, id ? 'PATCH' : 'POST', input),
    remove: (school: string | undefined, entity: ServiceEntity, id: string, revision: number) => client.requestResource<null>(`${root(school)}/${entity}/${encoded(id)}`, 'DELETE', { revision }),
    decision: (target: string, target_revision: number, id: string, revision: number, decision: 'submit' | 'approve' | 'reject' | 'withdraw', reason: string, school?: string) => client.requestResource<{ id: string; revision: number; state: string }>(`${root(school)}/home-shortcuts/${encoded(target)}/review/${decision}`, 'POST', { revision:target_revision,version_id:id,version_revision:revision,reason }),
    catalog: (school: string, filters: ServiceFilters = {}) => client.requestResource<ServiceCatalog>(`${root(school)}/operation-services${serviceQuery(filters)}`),
    detail: (school: string, id: string) => client.requestResource<EffectiveService>(`${root(school)}/operation-services/${encoded(id)}`),
    listVisibility: (school: string, filters: Pick<ServiceFilters, 'page' | 'size' | 'search'> = {}) => client.requestResource<{ id: string; token: string; items: SchoolServiceVisibility[]; has_more: boolean }>(`${root(school)}/home-shortcut-visibility${serviceQuery(filters)}`),
    setVisibility: (school: string, id: string, revision: number, token: string, active: boolean) => client.requestResource<{ id: string; token: string }>(`${root(school)}/home-shortcut-visibility/${encoded(id)}`, 'PATCH', { revision, token, active }),
    event: (school: string, event: OperationEvent, signal?: Cancellation) => client.requestResource<{ id: string; accepted: boolean }>(`${root(school)}/operation-events`, 'POST', event, signal),
    outcome: (school: string, event: OperationOutcome, signal?: Cancellation) => client.requestResource<{ id: string; accepted: boolean }>(`${root(school)}/operation-action-events`, 'POST', event, signal),
    report: (school: string | undefined, starts_at: string, ends_at: string, filters: ReportFilters = {}) => client.requestResource<OperationReport>(`${root(school)}/operation-reports`, 'POST', { starts_at, ends_at, ...filters }),
    readReport: (school: string | undefined, id: string, page = 1, size = 30) => client.requestResource<OperationReport>(`${root(school)}/operation-reports/${encoded(id)}${serviceQuery({page,size})}`),
    exportReport: (school: string | undefined, id: string) => client.requestBinary(`${root(school)}/operation-reports/${encoded(id)}/export`),
  }
}
