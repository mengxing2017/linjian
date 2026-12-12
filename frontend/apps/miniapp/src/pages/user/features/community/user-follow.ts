import { communityApi } from '../../../../features/community/api'

export async function setUserFollow(school: string, user: string, active: boolean) {
  try { await communityApi.follow(school, user, active) }
  catch (cause) {
    const profile = await communityApi.userProfile(school, user).catch(() => undefined)
    if (profile?.viewer.following !== active) throw cause
    return profile
  }
  return communityApi.userProfile(school, user)
}
