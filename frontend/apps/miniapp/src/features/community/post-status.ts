import { isPersonallyHidden, type PersonallyHiddenPost, type Post } from './api'

export function postVisibilityLabel(visibility: Post['visibility']): string {
  return {visible: '正常', hidden: '隐藏', offline: '系统下架', deleted: '已删除'}[visibility]
}

export function postAuditLabel(status: Post['audit_status']): string {
  return status === 'pending' ? '待审核' : status === 'rejected' ? '未通过审核' : ''
}

export function isPublicPost(post: Pick<Post, 'audience' | 'audit_status' | 'visibility'> | PersonallyHiddenPost): boolean {
  if (isPersonallyHidden(post)) return false
  return post.audience !== 'author_only' && post.audit_status === 'approved' && post.visibility === 'visible'
}

export function isListPostReadable(post: Pick<Post, 'author_id' | 'audience' | 'audit_status' | 'visibility'> | PersonallyHiddenPost, mine = false, userId?: string): boolean {
  if (isPersonallyHidden(post)) return false
  return mine
    ? !!userId && post.author_id === userId && post.visibility !== 'deleted'
    : isPublicPost(post)
}
