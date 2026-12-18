import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, DatePicker, Input, Select } from 'antd'
import { formatAdminDateTime } from '../../../shared/format-date'
import { directMessagesApi, type ModerationConversation, type ModerationFilter } from './api'
import { ConversationIdentity, ModerationReview, schoolLabel } from './moderation-review'
import './moderation.css'

type SchoolOption = { id: string; name: string }
type Props = { school?: string; schools?: SchoolOption[] }
type ListRequest = { filters: ModerationFilter; after?: string }

function ModerationFilters({ school, schools, onSearch }: Props & { onSearch: (filters: ModerationFilter) => void }) {
  const [filters, setFilters] = useState<ModerationFilter>({})
  const [dateReset, setDateReset] = useState(0)
  return <form className="dm-mod__filters" onSubmit={event => {
    event.preventDefault()
    onSearch({ ...filters, participant_keyword: filters.participant_keyword?.trim() || undefined, account_id: filters.account_id?.trim() || undefined })
  }}>
    {!school && <div className="dm-mod__field">
      <label htmlFor="dm-mod-school">归属学校</label>
      <Select id="dm-mod-school" value={filters.school_id} placeholder="全部学校" allowClear showSearch optionFilterProp="label"
        options={schools?.map(item => ({ value: item.id, label: item.name }))}
        onChange={school_id => setFilters({ ...filters, school_id })} />
    </div>}
    <label className="dm-mod__field">参与者昵称
      <Input value={filters.participant_keyword ?? ''} placeholder="输入昵称" onChange={event => setFilters({ ...filters, participant_keyword: event.target.value })} />
    </label>
    <label className="dm-mod__field">参与者账号 ID
      <Input value={filters.account_id ?? ''} placeholder="完整账号 ID" onChange={event => setFilters({ ...filters, account_id: event.target.value })} />
    </label>
    {!school && <div className="dm-mod__field">
      <label htmlFor="dm-mod-kind">会话类型</label>
      <Select id="dm-mod-kind" value={filters.kind} placeholder="全部类型" allowClear
        options={[{ value: 'peer', label: '普通会话' }, { value: 'official', label: '管理号会话' }]}
        onChange={kind => setFilters({ ...filters, kind })} />
    </div>}
    <div className="dm-mod__field">
      <label htmlFor="dm-mod-activity-start">最近活动（北京时间）</label>
      <DatePicker.RangePicker key={dateReset} id={{ start: 'dm-mod-activity-start', end: 'dm-mod-activity-end' }}
        showTime allowEmpty={[true, true]} placeholder={['最早活动时间', '最晚活动时间']}
        onChange={dates => setFilters({ ...filters,
          updated_from: dates?.[0]?.format('YYYY-MM-DDTHH:mm:ss+08:00'),
          updated_to: dates?.[1]?.format('YYYY-MM-DDTHH:mm:ss+08:00'),
        })} />
    </div>
    <div className="dm-mod__actions">
      <Button type="primary" htmlType="submit">查询会话</Button>
      <Button onClick={() => { setFilters({}); setDateReset(value => value + 1); onSearch({}) }}>重置</Button>
    </div>
  </form>
}

export function DirectMessageModeration(props: Props) {
  return <ModerationWorkspace key={props.school ?? 'platform'} {...props} />
}

function ModerationWorkspace({ school, schools }: Props) {
  const [request, setRequest] = useState<ListRequest>({ filters: {} })
  const [rows, setRows] = useState<ModerationConversation[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [selected, setSelected] = useState<ModerationConversation>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const listPosition = useRef(0)
  const restoreFocus = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void directMessagesApi.moderationList(school, request.filters, request.after, signal).then(result => {
      if (signal.aborted) return
      setRows(result.items)
      setNext(result.next_cursor)
    }).catch(() => {
      if (!signal.aborted) setError('会话加载失败，请重试。')
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [school, request])

  useLayoutEffect(() => {
    if (!selected && restoreFocus.current) {
      restoreFocus.current = false
      if (list.current) list.current.scrollTop = listPosition.current
      opener.current?.focus()
    }
  }, [selected])

  function load(filters: ModerationFilter, after?: string) {
    setSelected(undefined)
    setRows([])
    setNext(null)
    setError('')
    setLoading(true)
    if (list.current) list.current.scrollTop = 0
    setRequest({ filters, after })
  }

  return <div className="dm-mod" data-reading={Boolean(selected)}>
    <div className="dm-mod__search"><ModerationFilters school={school} schools={schools} onSearch={load} /></div>
    <div className="dm-mod__workspace">
      <section className="dm-mod__panel dm-mod__list" aria-labelledby="dm-mod-list-title">
        <header className="dm-mod__heading"><h2 id="dm-mod-list-title">会话列表</h2><span className="dm-mod__quiet" role="status">{loading ? '正在加载会话…' : !error && `本页 ${rows.length} 条`}</span></header>
        <div className="dm-mod__rows" ref={list}>
          {rows.map(row => <button key={row.id} type="button" className="dm-mod__row" aria-pressed={selected?.id === row.id}
            onClick={event => {
              opener.current = event.currentTarget
              listPosition.current = list.current?.scrollTop ?? 0
              setSelected(row)
            }}>
            <ConversationIdentity conversation={row} />
            <span className="dm-mod__quiet">{schoolLabel(row)} · {row.kind === 'official' ? '管理号会话' : '普通会话'} · {formatAdminDateTime(row.updated_at)}</span>
          </button>)}
          {!loading && !error && !rows.length && <p className="dm-mod__body">没有符合筛选条件的会话</p>}
          {error && <div className="dm-mod__body"><Alert type="error" title={error}
            action={<Button onClick={() => load(request.filters, request.after)}>重试加载会话</Button>} /></div>}
        </div>
        {next && <div className="dm-mod__body"><Button onClick={() => load(request.filters, next)}>下一页会话</Button></div>}
      </section>
      <section className="dm-mod__panel dm-mod__detail" aria-label="会话查阅">
        {selected ? <ModerationReview key={selected.id} school={school} conversation={selected} onClose={() => {
          restoreFocus.current = true
          setSelected(undefined)
        }} /> : <div className="dm-mod__gate"><h2>选择一条会话</h2><p className="dm-mod__quiet">可按参与者或最近活动时间定位。</p></div>}
      </section>
    </div>
  </div>
}
