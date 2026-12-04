import type { CommunityPost } from './api'

export interface PostShareEvent {
  from?: string
  target?: { dataset?: Record<string, unknown> }
}
type ShareablePost = Pick<CommunityPost, 'audience' | 'id' | 'school_id' | 'audit_status' | 'visibility'> & { can_share?: unknown }

const imageUrl = '/static/images/share-cover.png'
export function postShare(state: ShareablePost | undefined, school: string, id: string, enabled: boolean) {
  if (state?.audience === 'author_only' || !enabled || !state || state.can_share !== true || state.id !== id || state.school_id !== school || state.audit_status !== 'approved' || state.visibility !== 'visible')
    return { title: 'Linjian', path: '/pages/index/index', imageUrl }
  return { title: '在 Linjian 查看帖子', path: `/pages/index/detail?school=${encodeURIComponent(school)}&id=${encodeURIComponent(id)}`, imageUrl }
}
export function listPostShare(event: PostShareEvent | undefined, posts: CommunityPost[], school: string, enabled: boolean) {
  const data = event?.from === 'button' ? event.target?.dataset : undefined
  const post = data?.school === school && typeof data?.postId === 'string'
    ? posts.find(item => item.id === data.postId && item.school_id === school)
    : undefined
  return postShare(post, school, post?.id ?? '', enabled)
}

export function formatPostCount(value: number) {
  return value < 10000 ? String(value) : `${(value / 10000).toFixed(1).replace(/\.0$/, '')}万`
}
