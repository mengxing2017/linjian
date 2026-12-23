import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createClient } from '../src/http/client'
import { createSchoolPermissionsClient } from '../src/modules/schools'
import type { PermissionTree } from '../src/modules/schools'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
it('exposes a versioned display tree that references every permission exactly once', async () => {
  const document = fixture('school-permission-catalog')
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: document })
  const catalog = await createSchoolPermissionsClient(createClient(transport)).catalog('school')
  const tree: PermissionTree | undefined = catalog.tree
  expect(tree).toEqual(document.data.attributes.tree)
  const categories = tree?.categories ?? []
  const modules = categories.flatMap(category => category.modules)
  const ids = [...categories, ...modules].map(node => node.id)
  const leaves = modules.flatMap(module => module.permission_keys)
  expect(new Set(ids).size).toBe(ids.length)
  expect(leaves.sort()).toEqual(catalog.permissions.map(item => item.key).sort())
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/schools/school/permission-catalog')
})
it('provides all current leaves with valid dependencies and separate role defaults', () => {
  const catalog = fixture('school-permission-catalog').data.attributes
  const keys = new Set(catalog.permissions.map((item: { key: string }) => item.key))
  expect(keys.size).toBe(51)
  expect([...keys]).not.toContain('operation.qrcode.read')
  for (const [kind, allowed] of [['student', true], ['merchant', false]]) {
    expect(catalog.permissions).toContainEqual(expect.objectContaining({
      key: `identity.verification.${kind}.review`, applicable_roles: ['admin'],
      default_by_role: { admin: allowed, operator: false }, high_risk: true,
    }))
  }
  expect(catalog.permissions).toContainEqual(expect.objectContaining({
    key: 'content.direct_message.read', applicable_roles: ['admin'],
    default_by_role: { admin: false, operator: false }, high_risk: true,
  }))
  expect([...keys].filter((key) => String(key).startsWith('operation.shortcut.'))).toEqual([])
  expect([...keys]).not.toContain('operation.marketing.read')
  expect([...keys]).not.toContain('operation.marketing.update')
  expect([...keys]).not.toContain('operation.home_entry.read')
  expect([...keys]).not.toContain('operation.home_entry.publish')
  for (const definition of catalog.permissions) {
    const explicitGrant = ['operation.report.export', 'content.direct_message.read', 'identity.verification.merchant.review'].includes(definition.key)
      || ['operation.banner.', 'operation.popup.'].some(prefix => definition.key.startsWith(prefix))
    expect(definition.default_by_role.admin).toBe(!explicitGrant)
    for (const dependency of definition.requires) expect(keys.has(dependency)).toBe(true)
  }
  expect(keys.has('school.member.read')).toBe(false)
  expect(keys.has('school.member.recommendation.assign')).toBe(false)
  const simulation = catalog.permissions.find((item: { key: string }) => item.key === 'content.simulation.manage')
  expect(simulation.applicable_roles).toEqual(['admin', 'operator'])
  expect(simulation.default_by_role).toEqual({ admin: true, operator: true })
  for (const [permission, requires] of [['read', []], ['manage', ['operation.hot-ranking.read']]] as const) {
    expect(catalog.permissions.find((item: { key: string }) => item.key === `operation.hot-ranking.${permission}`)).toMatchObject({
      default_by_role: { admin: true, operator: false }, requires,
    })
  }
  expect(fixture('school-member-permissions').data.attributes.effective_permissions).toContain('content.simulation.manage')
})
it('sends versioned full replacements and preserves revision strings without numeric rounding', async () => {
  const transport = vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body:fixture('school-member-permissions')})
  const api = createSchoolPermissionsClient(createClient(transport))
  const input = fixture('school-member-authorization-input')
  const version = fixture('school-permission-catalog').data.attributes.catalog_version
  expect(input.data.attributes.catalog_version).toBe(version)
  const result = await api.save('school-id','operator-id',input.data.attributes)
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/schools/school-id/members/operator-id/authorization')
  expect(JSON.parse(transport.mock.calls[0][0].body)).toEqual(input)
  expect(result.revision).toBe('9007199254740994')
  expect(result.catalog_version).toBe(version)
})
it('separates management members from global candidates and sends server filters', async () => {
  const transport = vi.fn().mockResolvedValue({status:200,headers:{'content-type':'application/vnd.api+json'},body:{data:[],meta:{page:{number:2,size:30,has_more:false}}}})
  const api = createSchoolPermissionsClient(createClient(transport))
  await api.members('school',{page:2,search:'运营 & 管理',role:'operator',has_overrides:true})
  await api.candidates('school',{page:2})
  const members = new URL(transport.mock.calls[0][0].path,'https://local.example')
  expect(members.searchParams.get('search')).toBe('运营 & 管理')
  expect(members.searchParams.get('page[number]')).toBe('2')
  expect(members.searchParams.get('has_overrides')).toBe('true')
  expect(transport.mock.calls[1][0].path).toContain('/member-candidates?')
})

it('requires explicit platform authorization for banner permissions for both school roles', () => {
  const catalog = fixture('school-permission-catalog').data.attributes
  for (const key of ['operation.banner.read', 'operation.banner.create', 'operation.banner.update', 'operation.banner.delete']) {
    const permission = catalog.permissions.find((item: { key: string }) => item.key === key)
    expect(permission.default_by_role).toEqual({ admin: false, operator: false })
    expect(permission.applicable_roles).toEqual(['admin', 'operator'])
  }
})
