import { shallowRef } from 'vue'
import { displayApiOrigin } from '../../app/api-origin'
import { displayDenied } from '../../shared/display-snapshots'
import { session } from '../identity/session'
import { onScopeChange, scopeKey } from '../school-context/context'
import { miniappUserApi, type MiniappUser } from './api'

type ProfileDisplay = Pick<MiniappUser, 'nickname' | 'avatar_url'>
const entry = shallowRef<{ scope: string; value: ProfileDisplay; savedAt: number }>()
let pending: { scope: string; request: Promise<ProfileDisplay | undefined> } | undefined
let generation = 0
function scope() {
  return session.user ? JSON.stringify([displayApiOrigin(), scopeKey(), session.user.id, session.user.bound_school_id]) : ''
}
onScopeChange(() => { generation++; entry.value = undefined; pending = undefined })
export function cachedProfileDisplay() { return entry.value?.scope === scope() ? entry.value.value : undefined }
export function updateProfileDisplay(value: ProfileDisplay) {
  const key = scope()
  if (!key) return
  generation++; pending = undefined
  entry.value = { scope: key, value: { nickname: value.nickname, avatar_url: value.avatar_url }, savedAt: Date.now() }
}
export function readProfileDisplay(force = false): Promise<ProfileDisplay | undefined> {
  const key = scope(), turn = generation, cached = entry.value
  if (!key) return Promise.resolve(undefined)
  if (pending?.scope === key) return pending.request
  if (!force && cached?.scope === key && Date.now() - cached.savedAt >= 0 && Date.now() - cached.savedAt < 5 * 60_000) return Promise.resolve(cached.value)
  const current = () => key === scope() && turn === generation
  const request = miniappUserApi.profile().then(value => {
    if (!current()) return cachedProfileDisplay()
    const display = { nickname: value.nickname, avatar_url: value.avatar_url }
    entry.value = { scope: key, value: display, savedAt: Date.now() }
    return display
  }).catch((cause: unknown) => {
    if (!current()) return cachedProfileDisplay()
    if (displayDenied(cause)) { entry.value = undefined; throw cause }
    if (cached?.scope === key && !force) return cached.value
    throw cause
  }).finally(() => { if (pending?.request === request) pending = undefined })
  pending = { scope: key, request }
  return request
}
