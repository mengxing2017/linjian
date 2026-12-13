import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Drawer, Space, Table, Tag } from 'antd'
import { registrationBlockApi } from './api/client'
import type { CancellationReview } from './api/contract'
import { GovernancePageControls, GovernanceReadError } from './governance-pagination'
import { accountLookup, GovernanceSearchForm, type GovernanceSearch } from './governance-search'
import { GovernanceSubjectView, resolvedSubject } from './governance-subject'
import { formatAdminDateTime } from '../../../shared/format-date'

const phaseLabel = { processing: '清理中', manual_review: '待人工复核', completed: '已完成' }

type Search = GovernanceSearch<CancellationReview['phase']>

export function CancellationReviews({ search, onSearch, onBlocks }: { search: Search; onSearch: (next: Search) => void; onBlocks: (id: string) => void }) {
  const [viewing, setViewing] = useState<CancellationReview>()
  const { page, value, status: phase } = search
  const filters = { ...accountLookup(search), ...(phase ? { phase } : {}) }
  const query = useQuery({ queryKey: ['linjian', 'cancellation-reviews', page, filters], queryFn: ({ signal }) => registrationBlockApi.cancellationReviews(page, filters, signal), gcTime: 0 })
  const subject = viewing?.subject
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <GovernanceSearchForm search={search} onSearch={onSearch} statusLabel="全部清理阶段"
      modes={[{ value: 'record_id', label: '注销回执编号' }, { value: 'account_id', label: '原论坛用户 ID' }]}
      statuses={[{ value: 'processing', label: '清理中' }, { value: 'manual_review', label: '待人工复核' }, { value: 'completed', label: '已完成' }]} />
    <GovernanceReadError error={query.error} retry={() => void query.refetch()} />
    <Table<CancellationReview> rowKey="id" dataSource={query.data ?? []} loading={query.isFetching} pagination={false}
      scroll={{ x: 1090 }} locale={{ emptyText: query.isError ? '读取失败' : page > 1 ? '没有更多记录' : value || phase ? '没有匹配记录，请核对编号类型和完整编号' : '暂无注销记录' }} columns={[
        { title: '关联小程序账号', width: 285, render: (_, review) => <GovernanceSubjectView subject={review.subject} /> },
        { title: '清理阶段', render: (_, review) => <Tag color={review.phase === 'manual_review' ? 'gold' : 'default'}>{phaseLabel[review.phase]}</Tag> },
        { title: '注销回执编号', dataIndex: 'id', width: 285 },
        { title: '受理时间', render: (_, review) => formatAdminDateTime(review.created_at) },
        { title: '帖子 / 评论', render: (_, review) => `${review.post_count} / ${review.comment_count}` },
        { title: '重试次数', dataIndex: 'attempts' },
        { title: '最近错误', render: (_, review) => review.last_error_code || '—' },
        { title: '操作', fixed: 'right', width: 100, render: (_, review) => <Button size="small" onClick={() => setViewing(review)}>查看复核</Button> },
      ]} />
    <GovernancePageControls page={page} change={next => onSearch({ ...search, page: next })} count={query.data?.length} busy={query.isFetching} error={query.isError} subject="注销复核" />
    {viewing && <Drawer open title="注销清理复核详情" onClose={() => setViewing(undefined)}>
      <GovernanceSubjectView subject={subject} detail />
      <p>注销回执编号：{viewing.id}</p><p>清理阶段：{phaseLabel[viewing.phase]}</p>
      <p>账号状态：{viewing.state === 'cancelled' ? '已注销（微信与学校绑定已释放）' : '注销处理中'}</p>
      <p>受理时间：{formatAdminDateTime(viewing.created_at)}</p><p>清理完成时间：{viewing.completed_at ? formatAdminDateTime(viewing.completed_at) : '—'}</p>
      <p>帖子 / 评论：{viewing.post_count} / {viewing.comment_count}；重试：{viewing.attempts} 次</p>
      <p>最近错误：{viewing.last_error_code || '—'}</p>
      <p>待核对来源事件：{viewing.source_events.join('、') || '无'}</p>
      <p>待人工复核不代表清理完成。本页仅供核对，不恢复账号、不跳过清理。</p>
      {resolvedSubject(subject) && <><Button onClick={() => onBlocks(subject.account_id)}>查询同原账号的注册禁令</Button>
        <p>仅按原论坛用户 ID 查找；没有记录不代表该微信身份可以重新注册。</p></>}
    </Drawer>}
  </Space>
}
