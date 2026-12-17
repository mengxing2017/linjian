import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, Select, Space, Table, Tag } from 'antd'
import { useState } from 'react'
import { formatAdminDateTime } from '../../../shared/format-date'
import { hotRankingApi, type HotRankingPeriod, type HotRankingPreview, type HotRankingRecommendationInput, type HotRankingSettings } from './api'
import { errorMessage, fromBeijingInput, hotRankingKey, periodOptions, toBeijingInput } from './hot-ranking-shared'

type RecommendationDraft = { input: HotRankingRecommendationInput; id?: string }

export function HotRankingPreviewDrawer({ school, settings, draftSettings, recommendation, onClose }: {
  school: string
  settings?: HotRankingSettings
  draftSettings?: HotRankingSettings
  recommendation?: RecommendationDraft
  onClose: () => void
}) {
  const [open, setOpen] = useState(true)
  const [period, setPeriod] = useState<HotRankingPeriod>(recommendation?.input.period ?? settings?.default_period ?? 'week')
  const startsAt = recommendation?.input.starts_at
  const initialTime = startsAt && Date.parse(startsAt) > Date.now() ? toBeijingInput(startsAt) : ''
  const [time, setTime] = useState(initialTime)
  const [appliedTime, setAppliedTime] = useState(initialTime)
  const at = appliedTime && appliedTime === initialTime ? startsAt : fromBeijingInput(appliedTime)
  const isDraft = Boolean(draftSettings || recommendation)
  const preview = useQuery({
    queryKey: [...hotRankingKey(school), 'preview', period, at, draftSettings, recommendation],
    queryFn: ({ signal }) => isDraft
      ? hotRankingApi.previewDraft(school, { period, at, settings: draftSettings, recommendation: recommendation?.input, recommendation_id: recommendation?.id }, signal)
      : hotRankingApi.preview(school, period, at, signal),
    retry: false,
    gcTime: isDraft ? 0 : undefined,
    enabled: open,
  })
  const value = time === appliedTime ? preview.data : undefined

  function refresh() {
    if (time === appliedTime) void preview.refetch()
    else setAppliedTime(time)
  }

  const title = recommendation ? '推荐预览' : '榜单预览'
  return <Drawer open={open} size="large" title={title} aria-label={title}
    onClose={() => setOpen(false)} afterOpenChange={visible => { if (!visible) onClose() }}>
    <div className="hot-ranking-stack">
      <Space wrap>
        <Select aria-label="预览榜单周期" options={periodOptions} value={period} disabled={Boolean(recommendation)} onChange={value => { setPeriod(value); setAppliedTime(time) }} />
        <label className="hot-ranking-inline-field">模拟时间（北京时间）<Input type="datetime-local" value={time} onChange={event => setTime(event.target.value)} /></label>
        <Button loading={preview.isFetching && time === appliedTime} onClick={refresh}>刷新预览</Button>
      </Space>
      {isDraft && <div><Tag color="blue">{recommendation ? '未保存推荐预览' : '未发布配置预览'}</Tag></div>}
      {preview.isError && time === appliedTime && <Alert type="error" title={errorMessage(preview.error)} />}
      {value && <>
        <div className="hot-ranking-secondary">
          模拟 {formatAdminDateTime(value.at)} · 数据基准 {formatAdminDateTime(value.observed_at)} · 可用推荐名额 {value.available_slots}
        </div>
        {value.position !== null && <div><Tag color="blue">预计第 {value.position} 名</Tag></div>}
        {value.conflicts.length > 0 && <Alert type="warning" title="推荐时段重叠或超出名额" description={value.conflicts.join('、')} />}
        <Table<HotRankingPreview['items'][number]> size="small" rowKey="id" dataSource={value.items} pagination={false} scroll={{ x: 450 }}
          locale={{ emptyText: settings?.[`${period}_enabled`] === false ? '本周期未启用' : '本周期暂无上榜帖子' }} columns={[
            { title: '名次', dataIndex: 'rank', width: 64 },
            { title: '帖子', dataIndex: 'display_label' },
            { title: '来源', render: (_, item) => item.recommended ? <Tag color="blue">人工推荐</Tag> : '自然上榜' },
            { title: '点赞', dataIndex: 'like_count' },
            { title: '评论', dataIndex: 'comment_count' },
          ]} />
      </>}
    </div>
  </Drawer>
}
