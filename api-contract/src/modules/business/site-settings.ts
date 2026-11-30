import { requestResource } from "../../http/browser-client";

import type { PublicSiteSettings, AdminSiteSettings, SiteSettingsInput, SiteLogoPreparation } from './site-settings-types';
export type { PublicSiteSettings, AdminSiteSettings, SiteSettingsInput, SiteSettingsHistory, CopyrightEndMode } from './site-settings-types';

export const siteSettings = {
  prepareLogo: (logo_asset_id: string) => requestResource<SiteLogoPreparation>(
    '/api/v1/platform/site-logo-preparations', 'POST', { logo_asset_id },
  ),
  public: (signal?: AbortSignal) =>
    requestResource<PublicSiteSettings>(
      "/api/v1/site-settings",
      "GET",
      undefined,
      signal,
    ),
  read: (signal?: AbortSignal) =>
    requestResource<AdminSiteSettings>(
      "/api/v1/platform/site-settings",
      "GET",
      undefined,
      signal,
    ),
  update: (input: SiteSettingsInput) =>
    requestResource<AdminSiteSettings>(
      "/api/v1/platform/site-settings",
      "PUT",
      input,
    ),
};
