import type { Cancellation, Client } from '../../http/client'
import { operationsQuery } from './query'
import type { HomeEntryCarousel, HomeEntryConfig, HomeEntryDisplay, HomeEntryIcon, HomeEntryInput, HomeEntryManagement, HomeEntryResolved } from './home-entries'
import type {
  CustomerConfig,
  CustomerInput,
  Display,
  Feedback,
  FeedbackInput,
  Filters,
  HomePopupConfiguration,
  HomePopupEvent,
  HomePopupPreview,
  HomePopupRecord,
  HomePopupStatistics,
  Module,
  OperationInput,
  OperationResource,
} from './types'

export function createOperationsClient(c: Client) {
  const root = (s?: string) => (s ? `/api/v1/schools/${encodeURIComponent(s)}` : '/api/v1/platform')
  const popups = (school?: string, id?: string) => `${root(school)}/home-popups${id ? `/${encodeURIComponent(id)}` : ''}`
  const entries = (school: string) => `${root(school)}/home-entry-config`
  const entry = (school: string, id: string) => `${entries(school)}/items/${encodeURIComponent(id)}`
  const changeEntry = (path: string, method: string, attributes: object) =>
    c.requestResource<HomeEntryManagement>(path, method, attributes)
  return {
    postOptions: (
      school: string,
      context: 'operation.banner.create' | 'operation.banner.update' | 'operation.home_entry.read' | 'operation.popup.create' | 'operation.popup.update',
      search = '',
      signal?: Cancellation,
    ) =>
      c.requestCollection<{ id: string; display_label: string }>(
        `${root(school)}/operation-post-options?context=${encodeURIComponent(context)}&search=${encodeURIComponent(search)}`,
        signal,
      ),
    list: (s: string | undefined, m: Module, q: Filters = {}, signal?: Cancellation) =>
      c.requestCollection<OperationResource>(`${root(s)}/${m}${operationsQuery(q)}`, signal),
    get: (s: string | undefined, m: Module, id: string) =>
      c.requestResource<OperationResource>(`${root(s)}/${m}/${encodeURIComponent(id)}`),
    save: (s: string | undefined, m: Module, v: OperationInput, id?: string) =>
      c.requestResource<OperationResource>(
        `${root(s)}/${m}${id ? `/${encodeURIComponent(id)}` : ''}`,
        id ? 'PATCH' : 'POST',
        v,
      ),
    remove: (s: string | undefined, m: Module, id: string, revision: number) =>
      c.requestResource<null>(`${root(s)}/${m}/${encodeURIComponent(id)}`, 'DELETE', { revision }),
    customer: () => c.requestResource<CustomerConfig>('/api/v1/platform/customer-config'),
    saveCustomer: (v: CustomerInput) =>
      c.requestResource<CustomerConfig>('/api/v1/platform/customer-config', 'PATCH', v),
    feedback: (s: string, q: Filters = {}, signal?: Cancellation) =>
      c.requestCollection<Feedback>(`${root(s)}/feedback${operationsQuery(q)}`, signal),
    feedbackDetail: (s: string, id: string) =>
      c.requestResource<Feedback>(`${root(s)}/feedback/${encodeURIComponent(id)}`),
    deleteFeedback: (s: string, id: string, revision: number) =>
      c.requestResource<null>(`${root(s)}/feedback/${encodeURIComponent(id)}`, 'DELETE', {
        revision,
      }),
    submit: (s: string, v: FeedbackInput) =>
      c.requestResource<{ id: string; submitted: boolean }>(`${root(s)}/feedback`, 'POST', v),
    display: async (s: string) => {
      const display = await c.requestResource<Display>(`${root(s)}/operations-display`)
      if (!Array.isArray(display.home_popups) || Object.prototype.hasOwnProperty.call(display, 'qrcode')) throw new Error('无效的首页运营响应')
      return display
    },
    homePopups: (school?: string, query: Filters = {}, signal?: Cancellation) => c.requestCollection<HomePopupRecord>(`${popups(school)}${operationsQuery(query)}`, signal),
    homePopupStatistics: (school: string | undefined, id: string) => c.requestResource<HomePopupStatistics>(`${popups(school, id)}/statistics`),
    saveHomePopup: (school: string | undefined, revision: number, configuration: HomePopupConfiguration, id?: string) =>
      c.requestResource<HomePopupRecord>(popups(school, id), id ? 'PATCH' : 'POST', { revision, configuration }),
    publishHomePopup: (school: string | undefined, id: string, revision: number, remind_again: boolean) =>
      c.requestResource<HomePopupRecord>(`${popups(school, id)}/publish`, 'POST', { revision, remind_again }),
    setHomePopupVisibility: (school: string | undefined, id: string, revision: number, active: boolean) =>
      c.requestResource<HomePopupRecord>(`${popups(school, id)}/visibility`, 'POST', { revision, active }),
    deleteHomePopup: (school: string | undefined, id: string, revision: number) =>
      c.requestResource<null>(popups(school, id), 'DELETE', { revision }),
    previewHomePopups: (school: string, at: string) => c.requestResource<HomePopupPreview>(`${root(school)}/home-popup-preview?at=${encodeURIComponent(at)}`),
    homePopupEvent: (school: string, event: HomePopupEvent) =>
      c.requestResource<{ id: string; accepted: boolean }>(`${root(school)}/home-popup-events`, 'POST', event),
    homeEntries: (school: string, signal?: Cancellation) => c.requestResource<HomeEntryManagement>(entries(school), 'GET', undefined, signal),
    publishHomeEntries: (school: string, config: HomeEntryConfig) => c.requestResource<HomeEntryManagement>(`${root(school)}/home-entry-config`, 'PUT', config),
    createHomeEntry: (school: string, revision: number, item: HomeEntryInput) => changeEntry(`${entries(school)}/items`, 'POST', { revision, item }),
    editHomeEntry: (school: string, revision: number, item: HomeEntryInput) => changeEntry(entry(school, item.id), 'PATCH', { revision, item }),
    setHomeEntryStatus: (school: string, id: string, revision: number, active: boolean) => changeEntry(`${entry(school, id)}/status`, 'POST', { revision, active }),
    deleteHomeEntry: (school: string, id: string, revision: number) => changeEntry(entry(school, id), 'DELETE', { revision }),
    orderHomeEntries: (school: string, revision: number, item_ids: string[]) => changeEntry(`${entries(school)}/order`, 'PUT', { revision, item_ids }),
    saveHomeEntryCarousel: (school: string, revision: number, carousel: HomeEntryCarousel) => changeEntry(`${entries(school)}/carousel`, 'PATCH', { revision, ...carousel }),
    previewHomeEntries: (school: string, config: HomeEntryConfig, at: string, signal?: Cancellation) => c.requestResource<HomeEntryDisplay>(`${entries(school)}/preview`, 'POST', { config, at }, signal),
    homeEntryIcons: (school: string) => c.requestResource<{ id: string; items: HomeEntryIcon[] }>(`${root(school)}/home-entry-icons`),
    resolveHomeEntry: (school: string, id: string, revision: number) => c.requestResource<HomeEntryResolved>(`${root(school)}/home-entries/${encodeURIComponent(id)}/resolve`, 'POST', { revision }),
    event: (
      s: string,
      v: {
        event_id: string
        resource_id: string
        event_type: 'view' | 'click'
        display_cycle: string
        occurred_at: string
      },
    ) =>
      c.requestResource<{ id: string; accepted: boolean }>(`${root(s)}/operation-events`, 'POST', {
        ...v,
        channel: null,
        target_version_id: null,
        placement: 'home_banner',
        attempt_id: v.event_type === 'click' ? v.event_id : null,
      }),
  }
}
