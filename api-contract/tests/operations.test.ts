import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createClient } from '../src/http/client'
import { createOperationsClient } from '../src/modules/operations'
import type { HomeEntryConfig } from '../src/modules/operations/home-entries'
import type { HomePopupEvent } from '../src/modules/operations'

it('reads popup candidates without a legacy single QR field and sends popup events as JSON:API', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operations-display-home-popups.json', import.meta.url), 'utf8'))
  const headers = { 'content-type': 'application/vnd.api+json' }
  const transport = vi.fn().mockResolvedValueOnce({ status: 200, headers, body })
    .mockResolvedValueOnce({ status: 200, headers, body: { data: { type: 'home-popup-events', id: 'event', attributes: { accepted: true } } } })
  const api = createOperationsClient(createClient(transport))
  const display = await api.display('school')
  expect(display.home_popups?.[0]).toMatchObject({ id: 'notice', style: 'text', publication: 2, reminder: 1 })
  expect(display).not.toHaveProperty('qrcode')
  const event: HomePopupEvent = { event_id: 'event', resource_id: 'notice', publication: 2, attempt_id: 'attempt', entry: 'auto', event_type: 'view' }
  await expect(api.homePopupEvent('school', event)).resolves.toEqual({ id: 'event', accepted: true })
  const request = transport.mock.calls[1][0]
  expect(request.path).toBe('/api/v1/schools/school/home-popup-events')
  expect(JSON.parse(request.body).data).toEqual({ type: 'home-popup-events', attributes: event })
})
it('uses revisioned school shortcut publish, preview and resolve forms', async () => {
  const action = { kind: 'mini_program' as const, short_link: 'mp://FixtureToken' }
  const entry = { id: 'entry', title: '合作小程序', icon_key: 'star', active: true, promoted: false, starts_at: null, ends_at: null, action }
  const outgoing: HomeEntryConfig = { revision: 2, carousel: { autoplay: false, interval_seconds: 6 }, items: [entry] }
  const at = '2026-12-14T03:00:00Z'
  const body = { data: { type: 'home-entry-config', id: 'school', attributes: { config: outgoing } } }
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const api = createOperationsClient(createClient(transport))
  await expect(api.publishHomeEntries('school', outgoing)).resolves.toMatchObject({ config: outgoing })
  await api.previewHomeEntries('school', outgoing, at)
  const resolved = { ...action, target_title: entry.title }
  transport.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: { type: 'home-entry-resolve', id: entry.id, attributes: { action: resolved } } } })
  await expect(api.resolveHomeEntry('school', 'entry', 2)).resolves.toEqual({ id: entry.id, action: resolved })
  expect(transport.mock.calls.map(([request]) => [request.method, request.path, JSON.parse(request.body).data])).toEqual([
    ['PUT', '/api/v1/schools/school/home-entry-config', { type: 'home-entry-config', attributes: outgoing }],
    ['POST', '/api/v1/schools/school/home-entry-config/preview', { type: 'home-entry-preview', attributes: { config: outgoing, at } }],
    ['POST', '/api/v1/schools/school/home-entries/entry/resolve', { type: 'home-entry-resolve', attributes: { revision: 2 } }],
  ])
})
it('writes each home entry management operation with a revisioned JSON:API request', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/home-entry-management.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const api = createOperationsClient(createClient(transport))
  const item = body.data.attributes.config.items[0]
  const settings = { autoplay: false, interval_seconds: 6 }
  await expect(api.homeEntries('school')).resolves.toMatchObject({ display_statuses: { entry: 'not_displayed' } })
  await api.createHomeEntry('school', 2, item)
  await api.editHomeEntry('school', 2, item)
  await api.setHomeEntryStatus('school', 'entry', 2, true)
  await api.deleteHomeEntry('school', 'entry', 2)
  await api.orderHomeEntries('school', 2, ['entry'])
  await api.saveHomeEntryCarousel('school', 2, settings)
  expect(transport.mock.calls.slice(1).map(([request]) => [
    request.method,
    request.path.replace('/api/v1/schools/school/home-entry-config', ''),
    JSON.parse(request.body).data,
  ])).toEqual([
    ['POST', '/items', { type: 'home-entry-change', attributes: { revision: 2, item } }],
    ['PATCH', '/items/entry', { type: 'home-entry-change', attributes: { revision: 2, item } }],
    ['POST', '/items/entry/status', { type: 'home-entry-change', attributes: { revision: 2, active: true } }],
    ['DELETE', '/items/entry', { type: 'home-entry-change', attributes: { revision: 2 } }],
    ['PUT', '/order', { type: 'home-entry-change', attributes: { revision: 2, item_ids: ['entry'] } }],
    ['PATCH', '/carousel', { type: 'home-entry-change', attributes: { revision: 2, ...settings } }],
  ])
})
it.each(['enabled', 'empty'])('preserves enabled customer paths and null entries from the %s fixture', async state => {
  const body = JSON.parse(readFileSync(new URL(`../fixtures/operations-display-customer-${state}.json`, import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const api = createOperationsClient(createClient(transport))
  const result = await api.display('school')
  expect(result.customer).toEqual(body.data.attributes.customer)
  expect(result.customer.enabled).toBe(true)
  expect(result.customer.contact_sources?.business).toBe('unavailable')
  expect(result.customer.business).toBeNull()
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/schools/school/operations-display')
  if (state === 'enabled') expect(result.customer.service).toContain('?revision=2')
  else expect(result.customer.service).toBeNull()
})

it('uploads contact QR with a fixed usage and validates existing platform artwork', async () => {
  const { createProductClient } = await import('../src/modules/product-workflows/client')
  const requestResource = vi.fn().mockResolvedValue({ id: 'asset', policy_version: 1 })
  const api = createProductClient({ requestResource, requestCollection: vi.fn() })
  const bytes = new ArrayBuffer(8)
  await api.artwork.upload(undefined, bytes, undefined, 'customer_contact_qr')
  expect(requestResource).toHaveBeenCalledWith('/api/v1/platform/resource-artwork?usage=customer_contact_qr', 'POST', bytes)
  await api.artwork.prepareContactQr('asset')
  expect(requestResource).toHaveBeenCalledWith('/api/v1/platform/resource-artwork/asset/contact-qr-validation', 'POST', {})
})

it('preserves artwork MIME, pixel and byte metadata for QR selection policies', async () => {
  const { createProductClient } = await import('../src/modules/product-workflows/client')
  const body = JSON.parse(readFileSync(new URL('../fixtures/resource-artwork.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const result = await createProductClient(createClient(transport)).artwork.list()
  expect(result.items[0]).toMatchObject({ mime_type: 'image/png', width: 600, height: 600, size_bytes: 131072 })
})

it('sends contact QR validation through the real JSON:API serializer before saving configuration', async () => {
  const { createProductClient } = await import('../src/modules/product-workflows/client')
  const transport = vi.fn().mockResolvedValue({
    status: 200,
    headers: { 'content-type': 'application/vnd.api+json' },
    body: { data: { type: 'resource-artwork', id: 'asset', attributes: { policy_version: 1 } } },
  })
  const client = createClient(transport)
  const product = createProductClient(client)
  await expect(product.artwork.prepareContactQr('asset')).resolves.toEqual({ id: 'asset', policy_version: 1 })
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({
    path: '/api/v1/platform/resource-artwork/asset/contact-qr-validation',
    method: 'POST',
    body: JSON.stringify({ data: { type: 'resource-artwork', attributes: {} } }),
  }))
  const input = { revision: 1, enabled: true, service_asset_id: 'asset', join_asset_id: null, business_asset_id: null, fallback_asset_id: null, note: '' }
  await createOperationsClient(client).saveCustomer(input)
  expect(transport).toHaveBeenNthCalledWith(2, expect.objectContaining({
    path: '/api/v1/platform/customer-config',
    method: 'PATCH',
    body: JSON.stringify({ data: { type: 'customer-config', attributes: input } }),
  }))
})
it('identifies untitled post options by display label and searches body text', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operations-post-options.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const api = createOperationsClient(createClient(transport))
  const options = await api.postOptions('school', 'operation.banner.create', '想到什么')
  expect(options.items[0]).toEqual({ id: '50000000-0000-0000-0000-000000000001', display_label: '想到什么，就写什么。' })
  expect(transport.mock.calls[0][0].path).toContain(`search=${encodeURIComponent('想到什么')}`)
})
it('reads a hidden display and sends metric IDs and revisioned deletions as JSON:API', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operations-display.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
    .mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: null } })
  const api = createOperationsClient(createClient(transport))
  const display = await api.display('school')
  expect(display.customer.enabled).toBe(false)
  expect(display.home_entries?.items[0].icon_visual).toEqual({ version: 2, asset_key: 'megaphone', tone: 'scarlet' })
  expect(display.home_entries.items[1].action).toEqual({ kind: 'mini_program', target_title: '合作小程序' })
  await api.deleteFeedback('school', 'feedback-id', 3)
  expect(JSON.parse(transport.mock.calls[1][0].body)).toEqual({ data: { type: 'feedback', attributes: { revision: 3 } } })
  const event = { event_id: 'event', resource_id: 'ad', event_type: 'view' as const, display_cycle: 'cycle', occurred_at: '2026-11-10T09:00:00Z' }
  await api.event('school', event)
  expect(JSON.parse(transport.mock.calls[2][0].body)).toEqual({ data: { type: 'operation-events', attributes: { ...event, channel: null, target_version_id: null, placement: 'home_banner', attempt_id: null } } })
  await api.saveCustomer({ revision: 0, enabled: false, business_asset_id: null, join_asset_id: null, service_asset_id: null, fallback_asset_id: null, note: '' })
  expect(JSON.parse(transport.mock.calls[3][0].body).data.type).toBe('customer-config')
})
it('decodes defaults, customer state and historical feedback without inventing absent metadata', async () => {
  const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/operations-${name}.json`, import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('customer') })
    .mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('feedback') })
  const api = createOperationsClient(createClient(transport))
  expect(await api.customer()).toMatchObject({ enabled: false, revision: 0, fallback_asset_id: null })
  expect((await api.feedback('school')).items[0]).toMatchObject({ feedback_type: 'bug_report', submitted_ip: null, state: 'dismissed' })
})

it('preserves scoped operational image paths from the display fixture', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operations-display-banner.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const display = await createOperationsClient(createClient(transport)).display('30000000-0000-0000-0000-000000000001')
  expect(display.banners[0].image_url).toBe(`/api/v1/schools/${display.banners[0].school_id}/operation-media/${display.banners[0].id}`)
})

it('keeps nine ordered school and platform banners and exposes a stable capacity error', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operations-display-nine-banners.json', import.meta.url), 'utf8'))
  const error = JSON.parse(readFileSync(new URL('../fixtures/operations-banner-limit-error.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
    .mockResolvedValueOnce({ status: 409, headers: { 'content-type': 'application/vnd.api+json' }, body: error })
  const api = createOperationsClient(createClient(transport))
  const result = await api.display('school')
  expect(result.banners).toHaveLength(9)
  expect(result.banners.slice(0, 6).every(item => item.school_id !== null)).toBe(true)
  expect(result.banners.slice(6).every(item => item.school_id === null)).toBe(true)
  await expect(api.display('school')).rejects.toMatchObject({ status: 409, code: 'banner_limit_exceeded', message: error.errors[0].detail })
})

it('warns about banner quality without rejecting square or low-resolution artwork', async () => {
  const { homeBannerWarnings, HOME_BANNER_RATIO, MAX_HOME_BANNERS } = await import('../src/modules/operations')
  expect(HOME_BANNER_RATIO).toBe(3)
  expect(MAX_HOME_BANNERS).toBe(9)
  expect(homeBannerWarnings({ width: 1500, height: 500, size_bytes: 100000 })).toEqual([])
  expect(homeBannerWarnings({ width: 800, height: 800, size_bytes: 600000 })).toHaveLength(3)
})

it('rejects the legacy single QR operations display', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operations-display.json', import.meta.url), 'utf8'))
  delete body.data.attributes.home_popups
  body.data.attributes.qrcode = null
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  await expect(createOperationsClient(createClient(transport)).display('school')).rejects.toThrow('无效的首页运营响应')
})
