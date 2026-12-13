import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Image, Space, Tag } from 'antd'
import { EmojiText } from '../../../shared/emoji/emoji-text'
import { formatAdminDateTime } from '../../../shared/format-date'
import { ApiError, workspace, type CaseManagementView } from './api'
import { ReviewImage } from './review-image'
import { stateLabel } from './state-label'

type PostReference = { school: string; postId: string }

export function casePostId(record: CaseManagementView, school: string) {
  return record.kind === 'report' && record.school_id === school ? record.post_id || undefined : undefined
}

export function CasePostOriginalDisclosure({ school, postId }: PostReference) {
  const [expanded, setExpanded] = useState(false)
  const regionId = useId()
  return <>
    <Button type="link" aria-expanded={expanded} aria-controls={regionId} onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起原文' : '查看原文'}
    </Button>
    <div id={regionId} hidden={!expanded}>
      {expanded && <CasePostOriginal school={school} postId={postId} />}
    </div>
  </>
}

export function CasePostOriginal({ school, postId }: PostReference) {
  const original = useQuery({
    queryKey: ['linjian', 'case-post-original', school, postId],
    queryFn: ({ signal }) => workspace.review(school, postId, signal),
    refetchOnMount: 'always',
    retry: false,
    gcTime: 0,
  })
  if (original.fetchStatus === 'paused') {
    return <Alert type="warning" title="网络未连接，恢复后将继续读取原文" />
  }
  if (original.isFetching || !original.isFetchedAfterMount) {
    return <p role="status">正在读取帖子原文…</p>
  }
  if (original.isError) {
    switch (original.error instanceof ApiError ? original.error.status : undefined) {
      case 401: return <Alert type="warning" title="登录已失效，请重新登录后查看" />
      case 403: return <Alert type="warning" title="无权限查看帖子原文" />
      case 404: return <Alert type="info" title="帖子原文不可用，可能已删除" />
      default: return <Alert type="error" title="读取帖子原文失败" action={
        <Button onClick={() => void original.refetch()}>重试读取原文</Button>
      } />
    }
  }
  const post = original.data
  if (!post) return null
  return <section className="detail-section" aria-label="帖子原文">
    <Alert type="info" title="当前帖子内容，非举报时快照" />
    <Descriptions column={1} items={[
      { key: 'title', label: '标题', children: <EmojiText text={post.title || '未填写'} segments={post.title_segments} /> },
      { key: 'author', label: '作者昵称', children: post.author_nickname },
      { key: 'school', label: '学校', children: post.school_name },
      { key: 'created', label: '创建时间', children: formatAdminDateTime(post.created_at) },
      { key: 'audit', label: '审核状态', children: <Tag>{stateLabel(post.audit_status)}</Tag> },
      { key: 'visibility', label: '可见性', children: <Tag>{post.visibility === 'offline' ? '已下架' : stateLabel(post.visibility)}</Tag> },
      { key: 'audience', label: '作者可见范围', children: post.audience === 'author_only' ? '仅自己可见' : '公开' },
    ]} />
    <h3>帖子正文</h3>
    <p className="review-full-text"><EmojiText text={post.content} segments={post.content_segments} /></p>
    {post.images.length > 0 && <>
      <h3>帖子图片</h3>
      <Image.PreviewGroup>
        <Space wrap>{post.images.map((source, index) =>
          <ReviewImage key={`${post.revision}:${index}:${source}`} school={school} source={source} index={index} />
        )}</Space>
      </Image.PreviewGroup>
    </>}
  </section>
}
