import { formatAdminDateTime } from '../../../shared/format-date'
import { useEffect, useState } from 'react'
import { Alert, Button, Drawer, Flex, Table, Tag, Typography } from 'antd'
import { RowActions, actionColumn } from '../../../shared/row-actions'
import { advertisementStatusLabels, messageAdvertisements, type AdvertisementRevision } from './api'

export function AdvertisementHistory({ school, advertisement }: { school: string; advertisement: string }) {
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [response, setResponse] = useState<{ page: number; attempt: number; items: AdvertisementRevision[]; more: boolean; error?: string }>()
  const [selected, setSelected] = useState<AdvertisementRevision | null>(null)
  const result = response?.page === page && response.attempt === attempt ? response : undefined

  useEffect(() => {
    const controller = new AbortController()
    messageAdvertisements.history(school, advertisement, page, controller.signal).then(result => {
      if (!controller.signal.aborted) setResponse({ page, attempt, items: result.items, more: result.page.has_more })
    }).catch(failure => {
      if (!controller.signal.aborted) setResponse({ page, attempt, items: [], more: false, error: String(failure) })
    })
    return () => controller.abort()
  }, [school, advertisement, page, attempt])

  function goTo(next: number) {
    setSelected(null)
    setPage(next)
    setAttempt(value => value + 1)
  }

  return <Flex vertical gap={12}>
    <Typography.Text type="secondary">查看当前广告的修订全文与审核意见。</Typography.Text>
    {result?.error ? <Alert type="error" title={`读取修订历史失败：${result.error}`}
      action={<Button onClick={() => goTo(page)}>重试读取历史</Button>} /> : <Table<AdvertisementRevision>
      size="small" rowKey="id" dataSource={result?.items ?? []} loading={!result} pagination={false} scroll={{ x: 760 }}
      locale={{ emptyText: result ? '当前广告暂无修订记录' : '正在读取修订历史…' }} columns={[
        { title: '版本', dataIndex: 'number', width: 75, render: number => `v${number}` },
        { title: '状态', dataIndex: 'status', width: 120, render: (status: AdvertisementRevision['status']) => advertisementStatusLabels[status] },
        { title: '文案', dataIndex: 'content', ellipsis: true },
        { title: '提交时间', width: 180, render: (_, row) => formatAdminDateTime(row.submitted_at) },
        { title: '审核说明', ellipsis: true, render: (_, row) => row.decision?.reason || '—' },
        actionColumn<AdvertisementRevision>({ width: 100, render: row => <RowActions label={`修订 ${row.number}`} actions={[{ key: 'detail', label: '查看全文', onClick: () => setSelected(row) }]} /> }),
      ]} />}
    {!result?.error && <Flex gap={10} align="center" justify="end" wrap>
      <Button disabled={!result || page === 1} onClick={() => goTo(page - 1)}>上一页</Button>
      <Typography.Text>第 {page} 页</Typography.Text>
      <Button disabled={!result?.more} onClick={() => goTo(page + 1)}>下一页</Button>
    </Flex>}
    <Drawer title={`修订 ${selected?.number ?? ''} 全文`} size="min(480px, 100vw)" open={!!selected} destroyOnHidden onClose={() => setSelected(null)}>
      {selected && <Flex vertical gap={10}>
        <div><Tag>{advertisementStatusLabels[selected.status]}</Tag></div>
        <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.content}</Typography.Paragraph>
        <Typography.Text type="secondary">提交时间：{formatAdminDateTime(selected.submitted_at, '尚未提交')}</Typography.Text>
        {selected.decision && <Typography.Text type="secondary">审核时间：{formatAdminDateTime(selected.decision.reviewed_at)}</Typography.Text>}
        {selected.decision?.reason && <Typography.Paragraph>审核说明：{selected.decision.reason}</Typography.Paragraph>}
      </Flex>}
    </Drawer>
  </Flex>
}
