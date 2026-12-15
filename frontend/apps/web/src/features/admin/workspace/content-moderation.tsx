import { Space } from 'antd'
import { AdminPageTabs } from '../admin-page-tabs'
import { useSchoolPermission } from './permissions-context'
import { useSearchParams } from 'react-router-dom'
import type { School } from './api'
import { AuditModes } from './audit-modes'
import { CommentReviews } from './comment-reviews'
import { PostManagement } from './post-management'

export function ContentModeration({ school, canEditModes, platformAdmin = false, schoolAdmin = false, publisher, publisherId, refresh }: { school: School; canEditModes: boolean; platformAdmin?: boolean; schoolAdmin?: boolean; publisher?: string; publisherId?: string; refresh: () => Promise<void> }) {
  const [params, setParams] = useSearchParams()
  const can = useSchoolPermission()
  const items = [
    { key: 'posts', label: '帖子管理', children: <PostManagement publisherId={publisherId} key={school.id} context={`学校：${school.name}；发布人：${publisher || "当前登录账号"}；帖子审核模式：${school.config.post_audit_mode === "auto" ? "自动审核" : "人工审核"}`} school={school.id} platformAdmin={platformAdmin} schoolAdmin={schoolAdmin} /> },
    { key: 'comments', label: '评论管理', children: <CommentReviews school={school} refresh={refresh} /> },
  ].filter(item => can(item.key === 'posts' ? 'content.post.read' : 'content.comment.read'))
  if (!items.length) return null
  const activeKey = (items.find(item => item.key === params.get('subview')) ?? items[0]).key
  return <Space orientation="vertical" className="full-width">
    <AuditModes school={school} canEdit={canEditModes} />
    {items.length === 1 ? items[0].children : <AdminPageTabs destroyOnHidden activeKey={activeKey} onChange={key => setParams(previous => {
      const next = new URLSearchParams(previous)
      next.set('subview', key)
      return next
    })} items={items} />}
  </Space>
}
