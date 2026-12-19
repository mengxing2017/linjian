import { expect, it } from 'vitest'
import type { MemberPermissions, PermissionDefinition } from './api'
import { applySettings, conflictDraft, initialDraft, permissionView, serializeOverrides } from './member-permission-draft'

const base: MemberPermissions = { id: 'user', school_id: 'school', username: 'user', display_name: '成员', role: 'operator', mode: 'school', active: true, revision: '1', catalog_version: '1', overrides: [], effective_permissions: ['content.post.read', 'content.post.review'] }
const definitions: PermissionDefinition[] = [
  { id: 'P01', key: 'content.post.read', name: '查看帖子', group: '内容治理', description: '', applicable_roles: ['admin', 'operator'], default_by_role: { admin: true, operator: true }, requires: [], high_risk: false },
  { id: 'P02', key: 'content.post.review', name: '审核帖子', group: '内容治理', description: '', applicable_roles: ['admin', 'operator'], default_by_role: { admin: true, operator: true }, requires: ['content.post.read'], high_risk: false },
  { id: 'P07', key: 'post.recommend', name: '推荐帖子', group: '内容治理', description: '', applicable_roles: ['admin', 'operator'], default_by_role: { admin: true, operator: false }, requires: ['content.post.read'], high_risk: true },
]

it('shows overrides with unchanged effective results and omits inherited keys on serialization', () => {
  const draft = initialDraft(base)
  draft.overrides = applySettings(draft.overrides, [['content.post.read', 'allow']])
  const view = permissionView(definitions, base, draft, 'full')
  expect(view.changes.map(row => row.definition.key)).toEqual(['content.post.read'])
  expect([...view.effective]).toEqual(base.effective_permissions)
  expect(serializeOverrides(applySettings(draft.overrides, [['content.post.read', 'inherit']]))).toEqual([])
})

it('ignores draft changes when viewing the actual read-only snapshot', () => {
  const snapshot = { ...base, effective_permissions: [] }
  const draft = initialDraft(snapshot)
  draft.overrides = applySettings(draft.overrides, [['content.post.read', 'allow'], ['post.recommend', 'allow']])
  const view = permissionView(definitions, snapshot, draft, 'read')
  expect(view.rows[0]).toMatchObject({ defaultAllowed: true, result: 'deny', editable: false })
  expect(view.rows[2]).toMatchObject({ result: 'deny', editable: false, missing: [] })
})

it('reapplies selected changes only and preserves unrelated latest overrides', () => {
  const draft = initialDraft(base)
  draft.overrides = applySettings(draft.overrides, [['post.recommend', 'allow'], ['content.post.review', 'deny']])
  const latest: MemberPermissions = { ...base, revision: '9223372036854775806', overrides: [{ permission_key: 'content.post.read', effect: 'deny' }] }
  const rebased = conflictDraft(base, draft, latest, 'full', false, new Set(['post.recommend']))
  expect(serializeOverrides(rebased.overrides)).toEqual([{ permission_key: 'content.post.read', effect: 'deny' }, { permission_key: 'post.recommend', effect: 'allow' }])
})
