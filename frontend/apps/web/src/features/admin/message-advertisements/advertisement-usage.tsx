import { formatAdminDateTime } from '../../../shared/format-date'
import { Alert, Button, Flex, Spin, Table, Tag, Typography } from 'antd'
import type { MessageAdvertisement } from './api'

type Usage = MessageAdvertisement['recent_usage'][number]
const resultLabels: Record<Usage['result'], string> = {
  applied: '已追加',
  message_budget_exceeded: '消息剩余字数不足，未追加广告',
  no_approved_advertisement: '无已通过广告',
}

export function AdvertisementUsage({ config, refreshing, error, onRefresh }: {
  config: MessageAdvertisement | null | undefined
  refreshing: boolean
  error: string
  onRefresh: () => void
}) {
  return <Flex vertical gap={12}>
    <Flex align="center" justify="space-between" gap={10} wrap>
      <Flex gap={8} align="center" wrap><Typography.Text strong>最近消息采用情况</Typography.Text><Tag>最近记录 · 非送达回执</Tag></Flex>
      <Button disabled={refreshing} onClick={onRefresh}>刷新记录</Button>
    </Flex>
    <Typography.Text type="secondary">最多展示当前广告最近 10 条记录，仅表示文案是否被追加。</Typography.Text>
    {refreshing ? <Spin /> : error ? <Alert type="error" title={`读取采用记录失败：${error}`} />
      : !config ? <Alert type="info" title="暂无当前广告配置" />
        : !config.recent_usage.length ? <Alert type="info" title="当前广告暂无采用记录" />
          : <Table<Usage> size="small" rowKey="event_id" dataSource={config.recent_usage} pagination={false} scroll={{ x: 700 }} columns={[
            { title: '消息内容确定时间（北京时间）', width: 200, render: (_, row) => formatAdminDateTime(row.frozen_at) },
            { title: '追加结果', render: (_, row) => <Tag color={row.result === 'applied' ? 'green' : row.result === 'message_budget_exceeded' ? 'gold' : undefined}>{resultLabels[row.result]}</Tag> },
            { title: '追加前／后字数', render: (_, row) => `${row.base_length} → ${row.final_length}` },
            { title: '事件编号', dataIndex: 'event_id' },
          ]} />}
  </Flex>
}
