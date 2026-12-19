import type { MemberPermissions, PermissionDefinition, PermissionEffect, PermissionOverride, PermissionTree } from './api'

export const recommendationKey = 'post.recommend'
export const effectLabels = { inherit: '继承默认', allow: '单独允许', deny: '单独禁止' }
export const resultLabels = { allow: '允许', deny: '禁止', unavailable: '角色不适用' }
export const roleLabel = (role: string) => ({ admin: '学校管理员', operator: '运营', member: '仅基础关系', revoked: '已撤销', unassigned: '未授权' }[role] ?? role)

export type Role = 'admin' | 'operator'
export type Setting = PermissionEffect | 'inherit'
export interface Draft { role: Role; overrides: Map<string, PermissionEffect> }
export type Mode = 'full' | 'recommendation' | 'read'

export function validPermissionTree(tree: PermissionTree | undefined, definitions: PermissionDefinition[]): tree is PermissionTree {
  if (!Array.isArray(tree?.categories) || !tree.categories.length) return false
  const ids = new Set<string>()
  const keys = new Set(definitions.map(item => item.key))
  if (keys.size !== definitions.length) return false
  function register(node: { id: string; label: string }) {
    if (!node || typeof node.id !== 'string' || !node.id.trim() || typeof node.label !== 'string' || !node.label.trim() || ids.has(node.id)) return false
    ids.add(node.id)
    return true
  }
  for (const category of tree.categories) {
    if (!register(category) || !Array.isArray(category.modules) || !category.modules.length) return false
    for (const module of category.modules) {
      if (!register(module) || !Array.isArray(module.permission_keys) || !module.permission_keys.length) return false
      for (const key of module.permission_keys) if (!keys.delete(key)) return false
    }
  }
  return keys.size === 0
}

export function overridesOf(snapshot: MemberPermissions) {
  return new Map(snapshot.overrides.map(item => [item.permission_key, item.effect]))
}

export function initialDraft(snapshot: MemberPermissions): Draft {
  return { role: snapshot.role === 'admin' ? 'admin' : 'operator', overrides: overridesOf(snapshot) }
}

export function applySettings(overrides: Draft['overrides'], changes: Iterable<readonly [string, Setting]>) {
  const next = new Map(overrides)
  for (const [key, value] of changes) {
    if (value === 'inherit') next.delete(key)
    else next.set(key, value)
  }
  return next
}

export function serializeOverrides(overrides: Draft['overrides']): PermissionOverride[] {
  return [...overrides].map(([permission_key, effect]) => ({ permission_key, effect }))
}

export function draftChanges(base: MemberPermissions, draft: Draft, mode: Mode) {
  const previous = overridesOf(base)
  const keys = mode === 'full' ? new Set([...previous.keys(), ...draft.overrides.keys()]) : mode === 'recommendation' ? [recommendationKey] : []
  return [...keys].flatMap(key => {
    const before: Setting = previous.get(key) ?? 'inherit'
    const after: Setting = draft.overrides.get(key) ?? 'inherit'
    return before === after ? [] : [{ key, before, after }]
  })
}

export function permissionView(definitions: PermissionDefinition[], base: MemberPermissions, draft: Draft, mode: Mode) {
  const previous = overridesOf(base)
  const actual = new Set(base.effective_permissions)
  const role = mode === 'full' ? draft.role : base.role
  const rows = definitions.map(definition => {
    const applicable = (mode === 'full' || base.mode === 'school') && definition.applicable_roles.includes(role)
    const editable = applicable && (mode === 'full' || (mode === 'recommendation' && definition.key === recommendationKey))
    const setting = (mode === 'full' || editable ? draft.overrides : previous).get(definition.key) ?? 'inherit'
    const defaultAllowed = applicable ? Boolean(definition.default_by_role[role]) : undefined
    const allowed = editable ? (setting === 'inherit' ? defaultAllowed : setting === 'allow') : actual.has(definition.key)
    const unavailable = !applicable && base.mode !== 'platform' && (mode === 'full' || (!allowed && (base.role === 'admin' || base.role === 'operator')))
    const result = unavailable ? 'unavailable' : allowed ? 'allow' : 'deny'
    return { definition, editable, setting, defaultAllowed, unavailable, result } as const
  })
  const effective = new Set(rows.filter(row => row.result === 'allow').map(row => row.definition.key))
  const invalid = mode === 'full' ? [...draft.overrides.keys()].filter(key => !rows.some(row => row.definition.key === key && row.editable)) : []
  const changes = rows.filter(({ definition, setting, result }) => setting !== (previous.get(definition.key) ?? 'inherit') || (result === 'allow') !== actual.has(definition.key) || (mode === 'full' && (result === 'unavailable') !== ((base.role === 'operator' || base.role === 'admin') && !definition.applicable_roles.includes(base.role))))
  return { effective, invalid, changes, rows: rows.map(row => ({ ...row, missing: row.result === 'allow' && row.editable ? row.definition.requires.filter(key => !effective.has(key)) : [] })) }
}

export function conflictDraft(base: MemberPermissions, draft: Draft, latest: MemberPermissions, mode: Mode, keepRole: boolean, selected: Set<string>): Draft {
  const current = initialDraft(latest)
  return {
    role: mode === 'full' && keepRole ? draft.role : current.role,
    overrides: applySettings(current.overrides, draftChanges(base, draft, mode).filter(item => selected.has(item.key)).map(item => [item.key, item.after])),
  }
}
