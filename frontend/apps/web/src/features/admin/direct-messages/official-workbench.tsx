import { RequiredField } from '../../../shared/required-label'
import { formatAdminDateTime } from '../../../shared/format-date'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Checkbox, Descriptions, Input, List, Select, Space, Tag, Typography } from 'antd'
import { directMessagesApi, normalizeMessageText, type Agent, type Conversation, type DirectMessage, type DirectMessageReport, type MessageDraft } from './api'

export function OfficialWorkbench({ adminId, targetAccount, sendingEnabled }: { adminId: string; targetAccount?: string; sendingEnabled: boolean }) {
  const [agent, setAgent] = useState<Agent>()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [conversation, setConversation] = useState<Conversation>()
  const [messages, setMessages] = useState<DirectMessage[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [older, setOlder] = useState(false)
  const [target, setTarget] = useState(targetAccount ?? '')
  const [reason, setReason] = useState<'complaint' | 'content' | 'account'>('account')
  const [basis, setBasis] = useState('')
  const [draft, setDraft] = useState('')
  const [failed, setFailed] = useState<MessageDraft>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [unanswered, setUnanswered] = useState(false)
  const [grantTarget, setGrantTarget] = useState('')
  const [grant, setGrant] = useState<Agent>()
  const [reports, setReports] = useState<DirectMessageReport[]>([])
  const [evidence, setEvidence] = useState<DirectMessageReport>()
  const [resolution, setResolution] = useState('')
  const generation = useRef(0)
  const selected = useRef<string | undefined>(undefined)
  const latest = useRef(0)
  const readingHistory = useRef(false)
  const [hasNew, setHasNew] = useState(false)
  const draftKey = useRef<MessageDraft | undefined>(undefined)
  const currentTarget = useRef(target)
  const currentAgent = useRef<Agent | undefined>(undefined)
  const currentGrantTarget = useRef(grantTarget)
  const failedContact = useRef<{ target_account_id: string; contact_reason: 'complaint' | 'content' | 'account'; internal_basis: string } | undefined>(undefined)
  currentTarget.current = target
  currentGrantTarget.current = grantTarget
  const clearPrivate = useCallback(() => {
    generation.current++; selected.current = undefined; latest.current = 0
    readingHistory.current = false; setHasNew(false)
    currentAgent.current = undefined
    setAgent(undefined); setConversations([]); setConversation(undefined); setMessages([]); setReports([]); setEvidence(undefined); setDraft(''); setBasis(''); setFailed(undefined); draftKey.current = undefined; failedContact.current = undefined
  }, [])
  const failure = useCallback((cause: unknown) => {
    if (cause && typeof cause === 'object' && 'status' in cause && [401, 403].includes(Number(cause.status))) clearPrivate()
    setError(cause instanceof Error ? cause.message : '操作失败，请重试')
  }, [clearPrivate])
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const turn = generation.current
    try {
      const authorization = await directMessagesApi.agent(adminId)
      if (turn !== generation.current || signal?.aborted) return
      const previous = currentAgent.current
      if (previous && ((previous.can_contact && !authorization.can_contact) || (previous.can_review && !authorization.can_review))) {
        clearPrivate(); currentAgent.current = authorization; setAgent(authorization); return
      }
      currentAgent.current = authorization
      setAgent(authorization)
      if (!authorization.can_contact) { setConversations([]); setConversation(undefined); setMessages([]); selected.current = undefined; latest.current = 0; setDraft(''); setFailed(undefined); draftKey.current = undefined; failedContact.current = undefined }
      else {
        const result = await directMessagesApi.officialList(undefined, search, unanswered, signal)
        if (turn !== generation.current || signal?.aborted) return
        setConversations(result.items); setNext(result.next_cursor)
        const id = selected.current
        if (id) {
          const timeline = await directMessagesApi.officialMessages(id, latest.current ? { after: latest.current } : undefined, signal)
          if (turn !== generation.current || signal?.aborted || id !== selected.current) return
          setConversation(timeline.conversation)
          if (readingHistory.current) { if (timeline.items.length) setHasNew(true) }
          else setMessages(previous => [...new Map([...previous, ...timeline.items].map(item => [item.id, item])).values()].sort((first, second) => first.seq - second.seq).slice(-90))
          if (!latest.current) setOlder(timeline.has_more)
          latest.current = Math.max(latest.current, ...timeline.items.map(item => item.seq))
        }
      }
      if (!authorization.can_review) { setReports([]); setEvidence(undefined) }
      setError('')
      return true
    } catch (cause) { if (turn === generation.current && !signal?.aborted) failure(cause); return false }
  }, [adminId, search, unanswered, failure, clearPrivate])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, stopped = false, running = false, failures = 0
    const controller = new AbortController()
    async function tick() {
      if (stopped || running || document.hidden) return
      running = true
      const success = await refresh(controller.signal)
      failures = success === false ? failures + 1 : 0
      running = false
      if (!stopped) timer = setTimeout(() => void tick(), Math.min(60_000, (selected.current ? 5000 : 15000) * 2 ** failures) + Math.floor(Math.random() * 500))
    }
    const visibility = () => { if (timer) clearTimeout(timer); if (!document.hidden) void tick() }
    document.addEventListener('visibilitychange', visibility)
    void tick()
    return () => { stopped = true; controller.abort(); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [refresh])
  useEffect(() => () => { generation.current++ }, [])
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch (cause) { failure(cause) } finally { setBusy(false) }
  }
  async function open(item: Conversation) {
    generation.current++; selected.current = item.id; latest.current = 0
    readingHistory.current = false; setHasNew(false)
    setConversation(undefined); setMessages([]); setDraft(''); setBasis(''); setFailed(undefined); draftKey.current = undefined; failedContact.current = undefined; setTarget(item.target_account_id)
    await refresh()
  }
  function changeTarget(value: string) {
    generation.current++; selected.current = undefined; latest.current = 0
    readingHistory.current = false; setHasNew(false)
    setTarget(value); setConversation(undefined); setMessages([]); setDraft(''); setBasis(''); setFailed(undefined); draftKey.current = undefined; failedContact.current = undefined
  }
  async function send(retry = false) {
    if (!agent?.can_contact || !sendingEnabled) return
    const text = retry && failed ? failed.text : normalizeMessageText(draft)
    const outgoing = retry && failed ? failed : draftKey.current?.text === text ? draftKey.current : { text, client_message_id: crypto.randomUUID() }
    draftKey.current = outgoing
    const turn = generation.current, id = selected.current, account = target
    if (!id && !retry && !window.confirm(`以邻间管理号发送给账号：${account}。请确认目标账号及联系依据。`)) return
    try {
      if (id) await directMessagesApi.officialSend(id, outgoing)
      else {
        const contact = retry && failedContact.current ? failedContact.current : { target_account_id: account, contact_reason: reason, internal_basis: basis }
        failedContact.current = contact
        const result = await directMessagesApi.officialStart({ ...contact, ...outgoing })
        if (turn !== generation.current || currentTarget.current !== account) return
        selected.current = result.id
      }
      if (turn !== generation.current) return
      setDraft(''); setFailed(undefined); draftKey.current = undefined; failedContact.current = undefined
      await refresh()
    } catch (cause) { if (turn === generation.current) setFailed(outgoing); throw cause }
  }
  async function history() {
    const id = selected.current, first = messages[0]?.seq, turn = generation.current
    if (!id || !first) return
    const result = await directMessagesApi.officialMessages(id, { before: first })
    if (turn !== generation.current || selected.current !== id) return
    readingHistory.current = true
    setMessages(previous => [...new Map([...result.items, ...previous].map(item => [item.id, item])).values()].sort((first, second) => first.seq - second.seq).slice(0, 90)); setOlder(result.has_more)
  }
  async function loadReports() {
    const turn = generation.current
    const result = await directMessagesApi.reports()
    if (turn === generation.current && currentAgent.current?.can_review) setReports(result)
  }
  async function openEvidence(id: string) {
    const turn = generation.current
    const result = await directMessagesApi.evidence(id)
    if (turn === generation.current && currentAgent.current?.can_review) { setEvidence(result); setResolution('') }
  }
  async function resolveEvidence() {
    if (!evidence) return
    const turn = generation.current
    await directMessagesApi.resolve(evidence.id, resolution)
    if (turn !== generation.current || !currentAgent.current?.can_review) return
    setEvidence(undefined); await loadReports()
  }
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {error && <Alert type="error" title={error} showIcon />}
    <Card title="管理号操作授权（默认关闭）">
      <Space wrap><Input aria-label="授权管理员账号 ID" placeholder="平台管理员账号 ID" value={grantTarget} onChange={event => { setGrantTarget(event.target.value); setGrant(undefined) }} /><Button disabled={busy || !grantTarget} onClick={() => void run(async () => { const id = grantTarget; const result = await directMessagesApi.agent(id); if (id === currentGrantTarget.current) setGrant(result) })}>读取授权</Button></Space>
      {grant && <Space wrap><Checkbox checked={grant.can_contact} onChange={event => setGrant({ ...grant, can_contact: event.target.checked })}>接待官方会话</Checkbox><Checkbox checked={grant.can_review} onChange={event => setGrant({ ...grant, can_review: event.target.checked })}>审核最小举报证据</Checkbox><Button disabled={busy} onClick={() => void run(async () => { await directMessagesApi.setAgent(grant.id, { can_contact: grant.can_contact, can_review: grant.can_review }); await refresh() })}>保存授权并审计</Button></Space>}
    </Card>
    {agent && !agent.can_contact && <Alert type="warning" title="当前账号未获管理号接待授权，无法读取或发送官方私信" />}
    {agent?.can_contact && <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(0, 2fr)', gap: 16 }}>
      <Card title="官方会话队列"><Input.Search aria-label="搜索目标用户" placeholder="昵称或账号 ID" onSearch={setSearch} /><Checkbox checked={unanswered} onChange={event => setUnanswered(event.target.checked)}>仅未回复</Checkbox><List dataSource={conversations} renderItem={item => <List.Item><Button type="text" onClick={() => void run(() => open(item))}>{item.nickname} <Tag color="green">官方</Tag>{item.unread_count ? ` · ${item.unread_count}条未读` : ''}</Button></List.Item>} />{next && <Button disabled={busy} onClick={() => void run(async () => { const result = await directMessagesApi.officialList(next, search, unanswered); setConversations(previous => [...new Map([...previous, ...result.items].map(item => [item.id, item])).values()].slice(-60)); setNext(result.next_cursor) })}>加载更多</Button>}</Card>
      <Card title={conversation ? `${conversation.nickname} · 邻间管理号会话` : '首次联系'}>
        <RequiredField label="目标用户账号 ID" required={!conversation}>{field => <Input {...field} placeholder="目标用户账号 ID，不使用昵称代替" disabled={busy} value={target} onChange={event => changeTarget(event.target.value)} />}</RequiredField>
        {conversation && <Descriptions size="small" column={1} items={[{ key: 'target', label: '目标账号', children: conversation.target_account_id }, { key: 'school', label: '当前学校 ID', children: conversation.school_id ?? '尚未绑定' }, { key: 'reason', label: '联系事由', children: conversation.contact_reason }, { key: 'basis', label: '内部依据（不向用户展示）', children: conversation.internal_basis }]} />}
        {!conversation && <Space orientation="vertical" style={{ width: '100%', marginTop: 12 }}><Select aria-label="首次联系事由" value={reason} options={[{ value: 'complaint', label: '投诉核实' }, { value: 'content', label: '内容处理沟通' }, { value: 'account', label: '账号问题' }]} onChange={setReason} /><RequiredField label="首次联系内部依据">{field => <Input.TextArea {...field} value={basis} maxLength={1000} onChange={event => setBasis(event.target.value)} placeholder="内部依据，仅后台及审计可见" />}</RequiredField></Space>}
        {older && <Button disabled={busy} onClick={() => void run(history)}>加载更早消息</Button>}
        {readingHistory.current && <Button disabled={busy} onClick={() => void run(async () => { readingHistory.current = false; latest.current = 0; setHasNew(false); setMessages([]); await refresh() })}>{hasNew ? '有新消息 · 返回最新消息' : '返回最新消息'}</Button>}
        <div role="log" aria-label="官方会话时间线" style={{ maxHeight: 420, overflow: 'auto', margin: '16px 0' }}><List dataSource={messages} renderItem={item => <List.Item><Space orientation="vertical"><Typography.Text strong>{item.operator_account_id ? '邻间管理号 · 官方' : conversation?.nickname} · #{item.seq}</Typography.Text><Typography.Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.text ?? '消息正文已按保留规则清理'}</Typography.Text><Typography.Text type="secondary">{formatAdminDateTime(item.created_at)}{item.operator_account_id ? ` · 操作员 ${item.operator_account_id}` : ''}</Typography.Text></Space></List.Item>} /></div>
        {!!messages.length && <Button disabled={busy} onClick={() => void run(async () => { const last = messages[messages.length - 1]; if (selected.current) await directMessagesApi.officialRead(selected.current, last.seq); await refresh() })}>将已查看的消息标为已读</Button>}
        {!sendingEnabled && <Alert type="warning" title="私信暂停发送" />}
        <RequiredField label="官方私信正文" required={!conversation}>{field => <Input.TextArea {...field} placeholder="只支持纯文字，最多1000个Unicode码点" value={draft} disabled={busy || !sendingEnabled} onChange={event => setDraft(event.target.value)} autoSize={{ minRows: 3, maxRows: 8 }} />}</RequiredField>
        <Typography.Text type="secondary">{Array.from(draft).length}/1000</Typography.Text>
        <Button type="primary" disabled={busy || !sendingEnabled || !draft.trim() || Array.from(draft).length > 1000 || (!selected.current && (!target || !basis.trim()))} onClick={() => void run(() => send())}>发送官方私信</Button>
        {failed && <Alert type="warning" title="发送结果未确认" description={<Space orientation="vertical"><Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{failed.text}</Typography.Text><Button disabled={busy || !sendingEnabled} onClick={() => void run(() => send(true))}>原发送标识重试</Button></Space>} />}
      </Card>
    </div>}
    {agent?.can_review && <Card title="私信举报 · 仅最小证据"><Button disabled={busy} onClick={() => void run(loadReports)}>加载举报列表</Button><List dataSource={reports} renderItem={item => <List.Item><Space><Typography.Text>{item.reason} · {item.status}</Typography.Text><Button disabled={busy} onClick={() => void run(() => openEvidence(item.id))}>审计并查看证据</Button></Space></List.Item>} />{evidence && <Space orientation="vertical" style={{ width: '100%' }}><Typography.Text>{evidence.reason}</Typography.Text>{evidence.evidence?.map(item => <Typography.Paragraph key={item.id} style={{ whiteSpace: 'pre-wrap' }}>#{item.seq} {item.text}</Typography.Paragraph>)}<Input.TextArea aria-label="举报处理结果" value={resolution} onChange={event => setResolution(event.target.value)} maxLength={1000} /><Button disabled={busy || !resolution.trim()} onClick={() => void run(resolveEvidence)}>结案并审计</Button></Space>}</Card>}
  </Space>
}
