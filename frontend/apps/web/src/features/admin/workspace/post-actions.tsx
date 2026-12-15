import { useSchoolPermission } from './permissions-context'
import { workspace, type PostManagementView } from './api'
import { RowActions, type RowAction } from '../../../shared/row-actions'
import { useDialogs } from '../../../shared/use-dialogs'
export function PostRowActions({
  school,
  row,
  disabled,
  canRestrict,
  review,
  recommend,
  edit,
  act,
}: {
  school: string
  row: PostManagementView
  disabled: boolean
  canRestrict?: boolean
  recommend?: (id: string) => void
  review: (id: string) => void
  edit: (id: string) => void
  act: (action: () => Promise<unknown>) => Promise<void>
}) {
  const can = useSchoolPermission()
  const dialogs = useDialogs()
  const actions: RowAction[] = [
    {
      key: 'detail',
      label: row.audit_status === 'pending' ? '审核详情' : '详情',
      disabled,
      onClick: () => review(row.id),
    },
    {
      key: 'edit',
      label: '编辑',
      disabled: disabled || !can('content.post.edit'),
      onClick: () => edit(row.id),
    },
    ...(recommend && can('post.recommend')
      ? [
          {
            key: 'recommend',
            label: row.source_summary ? '重推' : '推送',
            disabled,
            onClick: () => recommend(row.id),
          },
        ]
      : []),
    ...(canRestrict ? [{
      key: 'author-only',
      label: row.admin_author_only ? '解除仅作者可见' : '设为仅作者可见',
      disabled,
      onClick: async () => {
        const message = row.admin_author_only
          ? '确认解除限制？帖子将按作者设置、审核和上下架状态决定是否公开。'
          : '设置后，仅作者可在社区查看此帖，其他用户打开时会看到「该帖子已隐藏」。'
        if (await dialogs.confirm(message)) {
          await act(() => workspace.postManagement.authorOnly(school, row.id, row.revision, !row.admin_author_only))
        }
      },
    }] : []),
    {
      key: 'delete',
      label: '删除',
      danger: true,
      disabled: disabled || !can('content.post.delete'),
      onClick: async () => {
        if (await dialogs.confirm(`确认删除“${row.display_label}”？帖子 ID：${row.id}。删除后无法恢复。`)) {
          await act(() => workspace.postManagement.delete(school, row.id, row.revision))
        }
      },
    },
  ]
  return (
    <>
      {dialogs.contextHolder}
      <RowActions label={row.display_label} actions={actions} />
    </>
  )
}
