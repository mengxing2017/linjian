import type { Client } from '../../http/client'
import type { PublicSiteSettings } from '../business/site-settings-types'

export function createSiteSettingsClient(client: Client) {
  return { public: () => client.requestResource<PublicSiteSettings>('/api/v1/site-settings') }
}
