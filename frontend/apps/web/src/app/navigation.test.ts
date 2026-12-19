import { rolePermissions } from '../test/permissions'
import { expect, it } from 'vitest'
import { navigation, navigationDomains, visibleNavigationKeys } from './navigation'

it('exposes complete forum management without sending capabilities', () => {
  expect(navigation.map((v) => v.key)).toEqual(
    expect.arrayContaining([
      'posts',
      'cases',
      'members',
      'settings',
      'schools',
      'accounts',
      'site-settings',
    ]),
  )
  expect(
    Object.fromEntries(
      navigationDomains.map(({ key }) => [
        key,
        navigation.filter((v) => v.domain === key).map((v) => v.key),
      ]),
    ),
  ).toEqual({
    statistics: ['statistics', 'statistics-content', 'statistics-registration', 'statistics-activity', 'statistics-schools'],
    forum: ['posts', 'home-menu', 'cases', 'blocked-words', 'platform-blocked-words', 'direct-message-moderation'],
    operations: ['group-qrcodes','home-entry-config','home-banners','hot-ranking','hot-ranking-settings','home-shortcuts','operation-reports','customer-config','feedback'],
    school: ['message-advertisements', 'message-advertisement-reviews', 'schools', 'miniapp-users', 'school-changes', 'verifications', 'members', 'settings'],
    source: ['source-connections', 'source-bindings', 'source-outbox'],
    administration: ['official-direct-messages', 'direct-message-settings', 'administrators', 'accounts', 'site-settings', 'legal-documents', 'miniapp-registration-settings', 'miniapp-account-governance', 'audit'],
  })
  expect(navigation.some((item) => item.key === 'comments')).toBe(false)
  expect(navigation.map((v) => v.key)).not.toEqual(
    expect.arrayContaining(['mobile-execution-tasks', 'broadcast-tasks']),
  )
})

it('keeps the original hot ranking view and protects both pages with the same school read grant', () => {
  expect(navigation.find(item => item.key === 'hot-ranking')?.label).toBe('热榜推荐')
  expect(navigation.find(item => item.key === 'hot-ranking-settings')?.label).toBe('热榜设置')
  expect(visibleNavigationKeys(false, 'operator')).not.toEqual(expect.arrayContaining(['hot-ranking', 'hot-ranking-settings']))
  expect(visibleNavigationKeys(false, 'operator', ['operation.hot-ranking.read'])).toEqual(expect.arrayContaining(['hot-ranking', 'hot-ranking-settings']))
})

it('shows identity review only for a school admin with at least one effective review grant', () => {
  expect(visibleNavigationKeys(true)).toContain('verifications')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).toContain('verifications')
  expect(visibleNavigationKeys(false, 'admin', [])).not.toContain('verifications')
  for (const kind of ['student', 'merchant']) {
    const permissions = [`identity.verification.${kind}.review`]
    expect(visibleNavigationKeys(false, 'admin', permissions)).toContain('verifications')
    expect(visibleNavigationKeys(false, 'operator', permissions)).not.toContain('verifications')
  }
})
it('keeps platform account and school management separate from school operators', () => {
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).toContain('posts')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).toContain('group-qrcodes')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).not.toContain('home-entry-config')
  for (const role of ['admin', 'operator'] as const) {
    expect(visibleNavigationKeys(false, role, [...rolePermissions(role), 'operation.home_entry.read', 'operation.home_entry.publish'])).not.toContain('home-entry-config')
  }
  expect(visibleNavigationKeys(true)).toContain('home-entry-config')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).not.toContain('customer-config')
  expect(visibleNavigationKeys(true)).toContain('customer-config')
  expect(visibleNavigationKeys(true)).toContain('home-shortcuts')
  expect(visibleNavigationKeys(false, 'admin', [...rolePermissions('admin'), 'operation.shortcut.read'])).not.toContain('home-shortcuts')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).not.toContain('accounts')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).toContain('members')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).not.toContain('schools')
  expect(visibleNavigationKeys(false, 'member')).toEqual([])
  expect(visibleNavigationKeys(true)).toContain('accounts')
  expect(visibleNavigationKeys(true)).toContain('miniapp-registration-settings')
  expect(visibleNavigationKeys(true)).toContain('miniapp-account-governance')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).not.toContain('miniapp-account-governance')
  expect(visibleNavigationKeys(true)).toContain('legal-documents')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).not.toContain('legal-documents')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).not.toContain('legal-documents')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).not.toContain('miniapp-registration-settings')
  expect(navigation.find((item) => item.key === 'accounts')?.label).toBe('后台账号')
})

it('places separate statistics navigation before forum and limits school comparison to platform admins', () => {
  expect(navigationDomains[0].key).toBe('statistics')
  expect(navigation.find((n) => n.key === 'statistics')?.label).toBe('统计概览')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('operator'))).toContain('statistics-activity')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).not.toContain('statistics-schools')
})

it('keeps school routing and audits platform-only even with arbitrary school permission keys', () => {
  const permissions = [...rolePermissions('admin'), 'source.binding.read', 'audit.school.read']
  for (const role of ['admin', 'operator']) {
    const visible = visibleNavigationKeys(false, role, permissions)
    expect(visible).not.toContain('source-bindings')
    expect(visible).not.toContain('audit')
  }
  expect(visibleNavigationKeys(true)).toEqual(expect.arrayContaining(['source-bindings', 'audit']))
})

it('separates school message advertisement management from platform review and banner displays', () => {
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).toContain('message-advertisements')
  expect(visibleNavigationKeys(false, 'operator', rolePermissions('admin'))).not.toContain('message-advertisements')
  expect(visibleNavigationKeys(false, 'admin', rolePermissions('admin'))).not.toContain('message-advertisement-reviews')
  expect(visibleNavigationKeys(true)).toContain('message-advertisement-reviews')
})
