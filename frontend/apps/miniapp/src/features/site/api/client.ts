import { createSiteSettingsClient } from '@linjian/api-contract/site-settings'
import { trustedOrigin } from '../../../app/transport'
import { client } from '../../../app/api'
export const siteSettingsApi = createSiteSettingsClient(client)

export function brandingImageUrl(path: string) {
  return trustedOrigin(import.meta.env.VITE_LINJIAN_API_BASE_URL ?? '') + path
}
