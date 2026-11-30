import { createSiteSettingsClient } from '@linjian/api-contract/site-settings'
import { trustedOrigin } from '../../../app/transport'
import { client } from '../../../app/api'
export const siteSettingsApi = createSiteSettingsClient(client)
export type { PublicSiteSettings } from '@linjian/api-contract/site-settings'

export function brandingImageUrl(path: string) {
  if (!/^\/api\/v1\/site-branding\/(?:logos\/[a-f0-9]{64}\/(?:miniapp|web|web-large)\.png|miniapp-login-background\?v=\d+)$/.test(path))
    throw new Error('无效的站点品牌图片路径')
  return trustedOrigin(import.meta.env.VITE_LINJIAN_API_BASE_URL ?? '') + path
}

export function siteSettingsOrigin() {
  try { return trustedOrigin(import.meta.env.VITE_LINJIAN_API_BASE_URL ?? '') } catch { return '' }
}
