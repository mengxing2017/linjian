import { navigate } from '../../shared/use-page'
import { schoolContext } from '../school-context/context'

export const validCommunityUserId = (value: string | null | undefined): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export function userHomePath(school: string, user: string | null | undefined) {
  return validCommunityUserId(school) && validCommunityUserId(user) ? `/pages/user/home?school=${encodeURIComponent(school)}&user=${encodeURIComponent(user)}` : undefined
}
export function openUserHome(user: string | null | undefined) {
  const path = userHomePath(schoolContext.id, user)
  if (path) navigate(path)
}
