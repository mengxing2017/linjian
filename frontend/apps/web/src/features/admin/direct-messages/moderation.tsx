import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, DatePicker, Input, List, Select, Space, Typography } from 'antd'
import { formatAdminDateTime } from '../../../shared/format-date'
import { directMessagesApi, type ModerationConversation, type ModerationFilter, type ModerationTimeline } from './api'

const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : '操作失败，请重试'

export function DirectMessageModeration({ school }: { school?: string }) {
  const [filters, setFilters] = useState<ModerationFilter>({})
  const [applied, setApplied] = useState<ModerationFilter>({})
  const [rows, setRows] = useState<ModerationConversation[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [selected, setSelected] = useState<ModerationConversation>()
  const [reason, setReason] = useState('')
  const [timeline, setTimeline] = useState<ModerationTimeline>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const flight = useRef<AbortController | undefined>(undefined)

  function resetView() {
    flight.current?.abort()
    flight.current = undefined
    setBusy(false)
    setTimeline(undefined)
    setReason('')
    setError('')
  }

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    flight.current?.abort()
    const controller = new AbortController()
    flight.current = controller
    setBusy(true)
    setError('')
    try {
      await operation(controller.signal)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setTimeline(undefined)
        setError(messageOf(cause))
      }
    } finally {
      if (flight.current === controller) {
        flight.current = undefined
        setBusy(false)
      }
    }
  }

  function load(filtersToUse: ModerationFilter, after?: string) {
    return run(async signal => {
      const result = await directMessagesApi.moderationList(school, filtersToUse, after, signal)
      if (signal.aborted) return
      setRows(result.items)
      setNext(result.next_cursor)
    })
  }

  useEffect(() => {
    void load({})
    return () => flight.current?.abort()
  }, [school])

  function search() {
    resetView()
    setSelected(undefined)
    setRows([])
    setNext(null)
    setApplied(filters)
    void load(filters)
  }

  function read(older = false) {
    if (!selected) return
    const input = older && timeline?.next_before_seq
      ? { review_id: timeline.review_id, before_seq: timeline.next_before_seq }
      : { reason: reason.trim() }
    return run(async signal => {
      const result = await directMessagesApi.moderationView(school, selected.id, input, signal)
      if (signal.aborted) return
      setTimeline(result)
      setReason('')
    })
  }

  return <Space orientation="vertical" style={{ width: '100%' }}>
    {error && <Alert type="error" title={error} />}
    <Card title="私信会话">
      <Space wrap>
        {!school && <Input aria-label="筛选学校 ID" placeholder="学校 ID" onChange={event => setFilters({ ...filters, school_id: event.target.value.trim() || undefined })} />}
        <Input aria-label="筛选参与者账号 ID" placeholder="参与者账号 ID" onChange={event => setFilters({ ...filters, account_id: event.target.value.trim() || undefined })} />
        {!school && <Select aria-label="会话类型" placeholder="会话类型" allowClear options={[{ value: 'peer', label: '普通会话' }, { value: 'official', label: '管理号会话' }]} onChange={kind => setFilters({ ...filters, kind })} />}
        <DatePicker.RangePicker showTime placeholder={['最早活动时间', '最晚活动时间']} onChange={dates => setFilters({ ...filters, updated_from: dates?.[0]?.toISOString(), updated_to: dates?.[1]?.toISOString() })} />
        <Button loading={busy} onClick={search}>查询会话</Button>
      </Space>
      <List dataSource={rows} renderItem={item => <List.Item actions={[<Button key="view" onClick={() => { resetView(); setSelected(item) }}>查看正文</Button>]}>
        <List.Item.Meta title={item.id} description={`${item.school_id ?? '平台管理号'} · ${item.low_account_id}${item.high_account_id ? ` / ${item.high_account_id}` : ''} · ${formatAdminDateTime(item.updated_at)}`} />
      </List.Item>} />
      {next && <Button disabled={busy} onClick={() => { resetView(); setSelected(undefined); void load(applied, next) }}>下一页会话</Button>}
    </Card>
    {selected && <Card title={`会话 ${selected.id}`} extra={<Button onClick={() => { resetView(); setSelected(undefined) }}>关闭正文</Button>}>
      {!timeline && <Space orientation="vertical" style={{ width: '100%' }}>
        <Input.TextArea aria-label="查阅事由" placeholder="填写监管查阅事由" value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
        <Button disabled={!reason.trim()} loading={busy} onClick={() => void read()}>记录事由并查阅</Button>
      </Space>}
      {timeline && <>
        <List dataSource={timeline.messages} renderItem={message => <List.Item><Space orientation="vertical">
          <Typography.Text type="secondary">#{message.seq} · {message.sender_principal_id} · {formatAdminDateTime(message.created_at)}</Typography.Text>
          <Typography.Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.text ?? '正文已清理或超过可查阅期限'}</Typography.Text>
        </Space></List.Item>} />
        {timeline.next_before_seq && <Button loading={busy} onClick={() => void read(true)}>查阅更早消息</Button>}
      </>}
    </Card>}
  </Space>
}
