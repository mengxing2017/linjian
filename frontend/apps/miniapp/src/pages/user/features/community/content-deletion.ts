export type DeletionKind = 'post' | 'comment' | 'reply'

const labels = { post: '帖子', comment: '评论', reply: '回复' }

export const deleteLabel = (kind: DeletionKind) => `删除${labels[kind]}`

export function confirmDeletion(kind: DeletionKind): Promise<boolean> {
  return new Promise(resolve => uni.showModal({
    title: `删除这条${labels[kind]}？`,
    content: kind === 'post' ? '删除后，整帖及其评论、回复将从论坛撤下。' : '仅删除所选条目，其他有效回复仍可查看。',
    cancelText: '取消', confirmText: '删除', confirmColor: '#b91c1c',
    success: result => resolve(result.confirm), fail: () => resolve(false),
  }))
}

export function deletionFailure(cause: unknown) {
  const status = cause && typeof cause === 'object' && 'status' in cause ? Number(cause.status) : undefined
  return {
    conflict: status === 409 || status === 404,
    uncertain: status === 0 || (status !== undefined && status >= 500) ||
      (status === undefined && !(cause && typeof cause === 'object' && 'code' in cause)),
  }
}
