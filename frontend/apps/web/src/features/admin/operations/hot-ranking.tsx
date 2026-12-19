import { PaginationControls } from '../../../shared/pagination-controls'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Empty, Modal, Select, Space, Table, Tag } from 'antd'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatAdminDateTime } from '../../../shared/format-date'
import { notifySuccess } from '../../../shared/notify'
import { useSchoolPermission } from '../workspace/permissions-context'
import { hotRankingApi, type HotRankingPeriod, type HotRankingRecommendation, type HotRankingStatus } from './api'
import { RecommendationEditor } from './hot-ranking-editor'
import { editableRecommendation, errorMessage, hotRankingKey, isVersionConflict, periodOptions } from './hot-ranking-shared'
import './hot-ranking.css'

const statuses: Record<HotRankingStatus, { label: string; color?: string }> = {
  scheduled: { label: '待生效', color: 'gold' },
  active: { label: '生效中', color: 'green' },
  expired: { label: '已到期' },
  withdrawn: { label: '已撤下' },
  invalidated: { label: '已失效', color: 'red' },
}

export function HotRankingRecommendations({ school }: { school: string }) {
  const canManage = useSchoolPermission()('operation.hot-ranking.manage')
  const cache = useQueryClient()
  const [period, setPeriod] = useState<HotRankingPeriod>('week')
  const [status, setStatus] = useState<HotRankingStatus>()
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<HotRankingRecommendation | null>()
  const [withdrawing, setWithdrawing] = useState<HotRankingRecommendation>()
  const [withdrawError, setWithdrawError] = useState('')
  const [withdrawConflict, setWithdrawConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const key = hotRankingKey(school)
  const recommendations = useQuery({
    queryKey: [...key, 'recommendations', period, status, page],
    queryFn: ({ signal }) => hotRankingApi.recommendations(school, period, page, status, signal),
    retry: false,
  })

  function refresh() {
    void cache.invalidateQueries({ queryKey: [...key, 'recommendations'] })
    void cache.invalidateQueries({ queryKey: [...key, 'preview'] })
  }

  function closeWithdraw() {
    setWithdrawing(undefined)
    setWithdrawError('')
    setWithdrawConflict(false)
  }

  async function withdraw() {
    if (!canManage || !withdrawing || pending.current) return
    pending.current = true
    setBusy(true)
    setWithdrawError('')
    try {
      if (withdrawConflict) {
        await recommendations.refetch({ throwOnError: true })
        closeWithdraw()
      } else {
        await hotRankingApi.withdraw(school, withdrawing.id, withdrawing.revision)
        closeWithdraw()
        refresh()
        notifySuccess('推荐已撤下')
      }
    } catch (error) {
      if (isVersionConflict(error)) setWithdrawConflict(true)
      setWithdrawError(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <section className="hot-ranking-card" aria-label="推荐记录">
    <div className="hot-ranking-toolbar">
      <div className="hot-ranking-filters">
        <Select className="hot-ranking-period" aria-label="榜单周期" value={period} options={periodOptions}
          onChange={value => { setPeriod(value); setPage(1) }} />
        <Select className="hot-ranking-status" aria-label="推荐状态" value={status ?? ''}
          options={[{ value: '', label: '全部状态' }, ...Object.entries(statuses).map(([value, item]) => ({ value, label: item.label }))]}
          onChange={value => { setStatus(value === '' ? undefined : value as HotRankingStatus); setPage(1) }} />
      </div>
      {canManage && <Button type="primary" onClick={() => setEditing(null)}>新增推荐</Button>}
    </div>
    {recommendations.isError && <Alert className="hot-ranking-within-card" type="error" showIcon title={errorMessage(recommendations.error)}
      action={<Button onClick={() => void recommendations.refetch()}>重试</Button>} />}
    <Table<HotRankingRecommendation> rowKey="id" dataSource={recommendations.data?.items ?? []}
      loading={recommendations.isFetching} pagination={false} scroll={{ x: 958 }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={status ? '没有符合筛选条件的推荐' : '暂无推荐记录'} /> }} columns={[
        { title: '帖子内容', dataIndex: 'post_excerpt', width: 300, ellipsis: true, render: (value: string | null | undefined, item) => value
          ? <Link to={`/community/${encodeURIComponent(school)}/posts/${encodeURIComponent(item.post_id)}`}>{value}</Link>
          : '帖子内容不可用' },
        { title: '顺序', dataIndex: 'priority', width: 64 },
        { title: '状态', width: 132, render: (_, item) => <>
          <Tag color={statuses[item.status].color}>{statuses[item.status].label}</Tag>
          {item.termination === 'post_unavailable' && <small className="hot-ranking-secondary">帖子失去公开资格</small>}
        </> },
        { title: '生效时间（北京时间）', width: 186, render: (_, item) => <div className="hot-ranking-time">
          {formatAdminDateTime(item.starts_at)}<small className="hot-ranking-secondary">至 {formatAdminDateTime(item.ends_at)}</small>
        </div> },
        { title: '推荐理由', dataIndex: 'reason', width: 160, ellipsis: true },
        { title: '操作', fixed: 'right', width: 116, render: (_, item) => canManage && editableRecommendation(item) ? <Space size={0}>
          <Button type="link" size="small" onClick={() => setEditing(item)}>编辑</Button>
          <Button type="link" size="small" danger onClick={() => setWithdrawing(item)}>撤下</Button>
        </Space> : '—' },
      ]} />
    {(page > 1 || recommendations.data?.page?.has_more) && <PaginationControls page={page} more={recommendations.data?.page?.has_more}
      busy={recommendations.isFetching} change={setPage} subject="热榜推荐" />}
    {canManage && editing !== undefined && <RecommendationEditor school={school} period={editing?.period ?? period} item={editing ?? undefined}
      onSaved={refresh} onClose={() => setEditing(undefined)} />}
    {canManage && withdrawing && <Modal open title="撤下这条推荐？" okText={withdrawConflict ? '加载最新记录' : '撤下'} cancelText="取消"
      confirmLoading={busy} okButtonProps={{ danger: !withdrawConflict }} closable={!busy} mask={{ closable: !busy }}
      onOk={() => void withdraw()} onCancel={() => { if (!pending.current) closeWithdraw() }}>
      {withdrawError ? <Alert type="error" showIcon title={withdrawError} /> : '撤下后，该帖子将退出人工推荐席位。'}
    </Modal>}
  </section>
}
