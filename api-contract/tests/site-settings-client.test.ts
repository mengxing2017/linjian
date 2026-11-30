import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createClient } from '../src/http/client'
import { createSiteSettingsClient } from '../src/modules/site-settings'

it('reads the public versioned login background through the platform-neutral client', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/site-settings-public.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const result = await createSiteSettingsClient(createClient(transport)).public()
  expect(result.miniapp_login_background_url).toBe('/api/v1/site-branding/miniapp-login-background?v=3')
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/site-settings')
  expect(transport.mock.calls[0][0].method).toBe('GET')
})
