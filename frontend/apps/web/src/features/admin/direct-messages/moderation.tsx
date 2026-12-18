import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, DatePicker, Input, List, Modal, Select, Space, Typography } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { formatAdminDateTime } from '../../../shared/format-date'
import { directMessagesApi, type ModerationConversation, type ModerationFilter, type ModerationTimeline } from './api'

const settingsKey = ['linjian', 'direct-message-settings']
const moderatorKey = (account: string) => ['linjian', 'direct-message-moderator', account]
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : '操作失败，请重试'

export function useDirectMessageModerator(account: string, enabled: boolean) {
  return useQuery({
    queryKey: moderatorKey(account), enabled, retry: false, refetchInterval: 15_000,
    queryFn: ({ signal }) => directMessagesApi.moderator(account, signal),
  })
}

export function useDirectMessageSettings(account: string, enabled = true) {
  return useQuery({
    queryKey: [...settingsKey, account], enabled, retry: false, refetchInterval: 10_000,
    queryFn: ({ signal }) => directMessagesApi.settings(signal),
  })
}

export function DirectMessageSettingsPage({ account }: { account: string }) {
  const cache = useQueryClient()
  const settings = useDirectMessageSettings(account)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [target, setTarget] = useState(account)
  const [checkedTarget, setCheckedTarget] = useState(account)
  const grant = useDirectMessageModerator(checkedTarget, true)
  const state = settings.data

  async function change(enabled: boolean, includePriorHistory?: boolean) {
    if (!state || busy) return
    setBusy(true)
    setError('')
    try {
      await cache.cancelQueries({ queryKey: settingsKey })
      const current = await directMessagesApi.setSettings({ enabled, revision: state.revision, include_prior_history: includePriorHistory })
      cache.setQueryData([...settingsKey, account], current)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      await settings.refetch()
      setBusy(false)
    }
  }

  async function changeGrant(canView: boolean) {
    setBusy(true)
    setError('')
    try {
      await cache.cancelQueries({ queryKey: moderatorKey(checkedTarget) })
      const result = await directMessagesApi.setModerator(checkedTarget, canView)
      cache.setQueryData(moderatorKey(checkedTarget), result)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      await grant.refetch()
      setBusy(false)
    }
  }

  return <Space orientation="vertical" style={{ width: '100%' }}>
    {error && <Alert type="error" title={error} />}
    <Card title="全站私信">
      {settings.isError && <Alert type="error" title="当前开关状态读取失败" action={<Button onClick={() => void settings.refetch()}>重试</Button>} />}
      {state && !settings.isError && <Space wrap>
        <Typography.Text>{state.enabled ? '已开启' : '已关闭'} · {formatAdminDateTime(state.changed_at)}</Typography.Text>
        {state.enabled
          ? <Button danger type="primary" loading={busy} onClick={() => void change(false)}>关闭私信</Button>
          : <Button loading={busy} onClick={() => Modal.confirm({ title: '重新开启全站私信？', content: '恢复普通私信与管理号私信。', onOk: () => change(true) })}>开启私信</Button>}
      </Space>}
    </Card>
    <Card title="上线前历史正文">
      {state && !settings.isError && <Space wrap>
        <Typography.Text>{state.include_prior_history ? '已纳入查阅范围' : '未纳入查阅范围'}</Typography.Text>
        <Button disabled={busy} onClick={() => Modal.confirm({ title: state.include_prior_history ? '停止查阅上线前历史正文？' : '开放上线前仍在保留期内的私信正文？', onOk: () => change(state.enabled, !state.include_prior_history) })}>{state.include_prior_history ? '停止查阅历史' : '开放历史查阅'}</Button>
      </Space>}
    </Card>
    <Card title="平台私信查阅授权">
      <Space wrap>
        <Input aria-label="平台管理员账号 ID" value={target} disabled={busy} onChange={event => setTarget(event.target.value)} />
        <Button disabled={busy || !target.trim()} onClick={() => target.trim() === checkedTarget ? void grant.refetch() : setCheckedTarget(target.trim())}>查询授权</Button>
        {grant.isError && <Typography.Text type="danger">读取授权失败</Typography.Text>}
        {grant.data && !grant.isError && checkedTarget === target.trim() && <Button disabled={busy} onClick={() => {
          const canView = !grant.data?.can_view
          Modal.confirm({ title: canView ? '允许此管理员查阅私信正文？' : '撤销此管理员的私信查阅授权？', onOk: () => changeGrant(canView) })
        }}>{grant.data.can_view ? '撤销授权' : '授予查阅权限'}</Button>}
      </Space>
    </Card>
  </Space>
}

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
