import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Modal, Space, Table, Tag } from 'antd'
import { registrationBlockApi } from './api/client'
import type { CancellationReview } from './api/contract'
import { GovernancePageControls, GovernanceReadError } from './governance-pagination'

const phaseLabel = { processing: '清理中', manual_review: '待人工复核', completed: '已完成' }

export function CancellationReviews({ page, setPage }: { page: number; setPage: (page: number) => void }) {
  const [viewing, setViewing] = useState<CancellationReview>()
  const query = useQuery({ queryKey: ['linjian', 'cancellation-reviews', page], queryFn: () => registrationBlockApi.cancellationReviews(page) })
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <GovernanceReadError error={query.error} retry={() => void query.refetch()} />
    <Table<CancellationReview> rowKey="id" dataSource={query.data ?? []} loading={query.isFetching} pagination={false}
      scroll={{ x: 970 }} locale={{ emptyText: query.isError ? '读取失败' : page > 1 ? '没有更多记录' : '暂无注销记录' }} columns={[
        { title: '注销编号', dataIndex: 'id', width: 315 },
        { title: '账号状态', render: (_, review) => review.state === 'cancelled' ? '已注销' : '注销处理中' },
        { title: '清理阶段', render: (_, review) => <Tag color={review.phase === 'manual_review' ? 'gold' : 'default'}>{phaseLabel[review.phase]}</Tag> },
        { title: '帖子 / 评论', render: (_, review) => `${review.post_count} / ${review.comment_count}` },
        { title: '重试次数', dataIndex: 'attempts' },
        { title: '最近错误', render: (_, review) => review.last_error_code || '—' },
        { title: '操作', fixed: 'right', width: 90, render: (_, review) => <Button size="small" onClick={() => setViewing(review)}>查看</Button> },
      ]} />
    <GovernancePageControls page={page} change={setPage} count={query.data?.length} busy={query.isFetching} error={query.isError} subject="注销复核" />
    {viewing && <Modal open title="注销清理复核详情" footer={null} onCancel={() => setViewing(undefined)}>
      <p>注销编号：{viewing.id}</p><p>清理阶段：{phaseLabel[viewing.phase]}</p>
      <p>待核对来源事件：{viewing.source_events.join('、') || '无'}</p>
      <p>待人工复核不代表清理完成。本页仅供核对，不恢复账号、不跳过清理。</p>
    </Modal>}
  </Space>
}
