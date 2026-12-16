import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient, resourceType } from '../src/http/client'
import { createServiceOperationsClient, serviceQuery } from '../src/modules/operations'
it('loads the platform icon directory and uses a scoped post picker', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: null } })
  const api = createServiceOperationsClient(createClient(transport))
  await api.icons()
  const body = JSON.parse(readFileSync(new URL('../fixtures/home-shortcut-post-options.json', import.meta.url), 'utf8'))
  transport.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const result = await api.postOptions('school-one', '校园 & 图书', 'post-one')
  expect(result.items).toEqual([{ id: 'post-one', title: '', display_label: '周五办理校园卡' }])
  const paths = transport.mock.calls.map(([request]) => request.path as string)
  expect(paths.map(resourceType)).toEqual(['service-icons', 'home-shortcut-post-options'])
  expect(paths[1]).toContain('/schools/school-one/home-shortcuts/post-options?')
  expect(paths[1]).toContain('&selected=post-one')
})
it('decodes the service catalog without manufacturing legacy display fields', async () => {
  const body=JSON.parse(readFileSync(new URL('../fixtures/operation-services.json',import.meta.url),'utf8'))
  const transport=vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body})
  const api=createServiceOperationsClient(createClient(transport))
  const result=await api.catalog('school-one',{page:2,size:24,search:'便民 & 校园'})
  expect(result.token).toBe('4:1')
  expect(result.items[0].icon).toBe('school')
  expect(result.items[0].icon_visual).toEqual({ version: 2, asset_key: 'campus', tone: 'blue' })
  expect(result.items[0].category_tag).toMatchObject({ name: '常用服务', sort_order: 10 })
  expect(result.items[0]).not.toHaveProperty('image_url')
  expect(transport.mock.calls[0][0].path).toContain('/schools/school-one/operation-services?')
  expect(serviceQuery({page:2,search:'a & b'})).toBe('?page%5Bnumber%5D=2&search=a%20%26%20b')
})
it('reads scoped category options and writes tags under the platform JSON:API type', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operation-service-tags.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
    .mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: null } })
  const api = createServiceOperationsClient(createClient(transport))
  const { items: [{ id, ...tag }] } = await api.tags()
  await api.saveTag(tag, id)
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/platform/operation-service-tags')
  expect(transport.mock.calls[1][0]).toMatchObject({ method: 'PATCH', path: `/api/v1/platform/operation-service-tags/${id}` })
  expect(JSON.parse(transport.mock.calls[1][0].body).data).toMatchObject({ type: 'operation-service-tags', attributes: tag })
})
it('updates status with only the expected revision and active flag in both scopes', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/home-shortcut-status.json', import.meta.url), 'utf8'))
  const transport=vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body})
  const api=createServiceOperationsClient(createClient(transport))
  for (const school of [undefined, 'school']) {
    expect(await api.setStatus(school, 'resource', 1, false)).toMatchObject({ id: 'resource', revision: 2, active: false })
    const request = transport.mock.lastCall![0]
    const root = school ? `/api/v1/schools/${school}` : '/api/v1/platform'
    expect(request).toMatchObject({ method: 'PATCH', path: `${root}/home-shortcuts/resource/status` })
    expect(JSON.parse(request.body).data).toMatchObject({ type: 'home-shortcuts', attributes: { revision: 1, active: false } })
    expect(Object.keys(JSON.parse(request.body).data.attributes).sort()).toEqual(['active', 'revision'])
  }
})
it('serializes service phase results as action events', async () => {
  const transport=vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body:{data:null}})
  const api=createServiceOperationsClient(createClient(transport))
  await api.outcome('school',{event_id:'outcome',click_id:'click',outcome:'copy_success',attempt_id:'click',stage:'clipboard_api',occurred_at:'2026-11-21T00:00:00Z'})
  expect(JSON.parse(transport.mock.calls[0][0].body).data.type).toBe('operation-action-events')
})
it('decodes the native short link unchanged for the selected school', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/operation-service-detail.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body})
  const api = createServiceOperationsClient(createClient(transport))
  const result = await api.detail('school','resource')
  expect(transport.mock.calls[0][0]).toMatchObject({method:'GET',path:'/api/v1/schools/school/operation-services/resource'})
  expect(result.destination?.action).toEqual({kind:'mini_program',short_link:'#小程序://图书服务/FixtureToken'})
})
it('binds report pagination and filters to explicit identifiers',async()=>{
  const transport=vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body:{data:null}})
  const api=createServiceOperationsClient(createClient(transport))
  await api.readReport(undefined,'snapshot',2,50)
  await api.report('school','2026-11-21T00:00:00+08:00','2026-11-22T00:00:00+08:00',{placement:'home_shortcut'})
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/platform/operation-reports/snapshot?page%5Bnumber%5D=2&page%5Bsize%5D=50')
  expect(JSON.parse(transport.mock.calls[1][0].body).data.attributes.placement).toBe('home_shortcut')
})
