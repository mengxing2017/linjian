import { displayApiOrigin } from '../../app/api-origin'
import { awaitCancellation } from '../../shared/await-cancellation'
import { createDisplaySnapshots, displayDenied } from '../../shared/display-snapshots'
import { session } from '../identity/session'
import type { Cancellation } from '../identity/api/contract'
import { schoolContext, scopeKey } from '../school-context/context'
import { homeMenuApi, type HomeMenu } from './api'

export type MenuDisplay = {
  settings: Pick<HomeMenu['settings'], 'latest_label' | 'latest_visible'>
  tags: Pick<HomeMenu['tags'][number], 'id' | 'name' | 'menu_status'>[]
}
const snapshots = createDisplaySnapshots('linjian:miniapp:home-menu:v1', 24 * 60 * 60_000, (value): value is MenuDisplay => {
  const item = value as Partial<MenuDisplay> | undefined
  return !!item?.settings && typeof item.settings.latest_label === 'string' && typeof item.settings.latest_visible === 'boolean'
    && Array.isArray(item.tags) && item.tags.every(tag => tag && typeof tag.id === 'string' && typeof tag.name === 'string' && ['shown', 'hot', 'hidden'].includes(tag.menu_status))
})
function storageScope(school: string) {
  const origin = displayApiOrigin(), account = session.user?.id
  return origin && account && school ? JSON.stringify([origin, account, school]) : ''
}
export function cachedHomeMenu(school: string) {
  const key = storageScope(school)
  return key ? snapshots.read(key) : undefined
}
const pending = new Map<string, Promise<HomeMenu>>()
export function readHomeMenu(school: string, signal?: Cancellation) {
  const scope = scopeKey(), stored = storageScope(school), key = JSON.stringify([scope, stored, school])
  const current = () => scope === scopeKey() && stored === storageScope(school) && school === schoolContext.id
  let request = pending.get(key)
  if (!request) {
    request = homeMenuApi.public(school).then(value => {
      if (!current()) throw new Error('学校或账号已变化')
      snapshots.write(stored, {
        settings: { latest_label: value.settings.latest_label, latest_visible: value.settings.latest_visible },
        tags: value.tags.map(({ id, name, menu_status }) => ({ id, name, menu_status })),
      })
      return value
    }).catch((cause: unknown) => {
      if (current() && stored && displayDenied(cause)) snapshots.clear(stored)
      throw cause
    }).finally(() => pending.delete(key))
    pending.set(key, request)
  }
  return awaitCancellation(request, signal)
}
