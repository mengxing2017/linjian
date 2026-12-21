import { navigate } from '../../shared/use-page'
import { schoolContext } from '../school-context/context'

export const validCommunityUserId = (value: string | null | undefined): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export function userHomePath(school: string, user: string | null | undefined) {
  return validCommunityUserId(school) && validCommunityUserId(user) ? `/pages/user/home?school=${encodeURIComponent(school)}&user=${encodeURIComponent(user)}` : undefined
}
export function isCancelledAuthor(user: string | null | undefined, state: unknown) {
  return user === null && state === 'cancelled'
}

export function canOpenAuthorHome(user: string | null | undefined, state: unknown) {
  return state === 'cancelled' ? isCancelledAuthor(user, state) : !!user
}

export function cancelledHomePath(school: string, kind?: 'following' | 'followers') {
  if (!validCommunityUserId(school)) return
  const query = `school=${encodeURIComponent(school)}&mode=cancelled`
  return kind ? `/pages/user/relations?${query}&kind=${kind}` : `/pages/user/home?${query}`
}

export function openUserHome(user: string | null | undefined, state?: unknown) {
  if (!canOpenAuthorHome(user, state)) return
  const path = isCancelledAuthor(user, state) ? cancelledHomePath(schoolContext.id) : userHomePath(schoolContext.id, user)
  if (path) navigate(path)
}
