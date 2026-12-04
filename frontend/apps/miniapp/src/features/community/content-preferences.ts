import type { communityApi } from './api'
import { invalidatePost, invalidatePreference, markPostHidden } from './post-invalidations'

type PreferenceApi = Pick<typeof communityApi, 'setContentPreference' | 'contentPreference'>
/** A transport timeout is an unknown outcome. Read our preference before reporting it. */
export async function setPreference(api: PreferenceApi, school: string, type: 'post' | 'comment', id: string, disliked: boolean) {
  try { await api.setContentPreference(school, type, id, disliked) }
  catch (cause) {
    if (!cause || typeof cause !== 'object' || !('status' in cause) || Number(cause.status) !== 0) throw cause
    const state = await api.contentPreference(school, type, id)
    if (state.disliked !== disliked) throw cause
  }
}
export function preferenceChanged(scope: string, school: string, type: 'post' | 'comment', id: string, disliked: boolean, post?: string) {
  if (type === 'post') markPostHidden(scope, school, id, disliked)
  invalidatePreference()
  if (post || type === 'post') invalidatePost(scope, school, post ?? id, true)
}
