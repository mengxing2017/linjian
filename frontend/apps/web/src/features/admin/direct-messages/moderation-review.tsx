import { useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Input } from 'antd'
import { formatAdminDateTime } from '../../../shared/format-date'
import { ApiError, directMessagesApi, type ModerationConversation, type ModerationParticipant, type ModerationTimeline } from './api'

type Message = ModerationTimeline['messages'][number]
type ScrollTarget = 'latest' | { seq: string; offset: number }

const unknown: ModerationParticipant = { principal_id: '', nickname: '未知用户', avatar_url: null, kind: 'account' }
const official: ModerationParticipant = { principal_id: '', nickname: '邻间管理号', avatar_url: null, kind: 'official' }
const nameOf = (person: ModerationParticipant) => person.kind === 'official' ? '邻间管理号 · 官方' : person.nickname
const participantsOf = (conversation: ModerationConversation) => conversation.participants ?? [
  { ...unknown, principal_id: conversation.low_account_id },
  conversation.kind === 'official' ? official : { ...unknown, principal_id: conversation.high_account_id ?? '' },
]

export const schoolLabel = (conversation: ModerationConversation) => conversation.school_name ?? conversation.school_id ?? '平台管理号'

function ParticipantAvatar({ person }: { person: ModerationParticipant }) {
  const [failed, setFailed] = useState(false)
  const url = person.avatar_url
  return !failed && person.kind === 'account' && url && /^\/api\/v1\/miniapp\/(?:default-)?avatar-assets\/[\w-]+$/.test(url)
    ? <img className="dm-mod__avatar" alt="" src={url} onError={() => setFailed(true)} />
    : <span className="dm-mod__avatar" aria-hidden="true">{person.kind === 'official' ? '官' : Array.from(person.nickname)[0] ?? '？'}</span>
}

function Avatar({ person }: { person: ModerationParticipant }) {
  return <ParticipantAvatar key={person.avatar_url} person={person} />
}

export function ConversationIdentity({ conversation }: { conversation: ModerationConversation }) {
  const [first, second] = participantsOf(conversation)
  return <span className="dm-mod__identity">
    <span className="dm-mod__pair"><Avatar person={first} /><Avatar person={second} /></span>
    <strong>{nameOf(first)} / {nameOf(second)}</strong>
  </span>
}

function MessageBubble({ message, people, time }: { message: Message; people: ModerationParticipant[]; time: string }) {
  const index = people.findIndex(person => person.principal_id === message.sender_principal_id)
  const sender = people[index] ?? unknown
  return <article className="dm-mod__message" data-side={index === 0 ? 'left' : index === 1 ? 'right' : 'unknown'} data-seq={message.seq}>
    <Avatar person={sender} />
    <div className="dm-mod__bubble-wrap">
      <div className="dm-mod__quiet">{nameOf(sender)} · <time dateTime={message.created_at}>{time}</time></div>
      <div className="dm-mod__bubble" data-cleared={message.text === null}>{message.text ?? '正文已清理或超过可查阅期限'}</div>
    </div>
  </article>
}

function mergeMessages(current: Message[], page: Message[]) {
  const bySeq = new Map(current.map(message => [message.seq, message]))
  for (const message of page) bySeq.set(message.seq, message)
  return [...bySeq.values()].sort((first, second) => first.seq - second.seq)
}

export function ModerationReview({ school, conversation, onClose }: { school?: string; conversation: ModerationConversation; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [timeline, setTimeline] = useState<ModerationTimeline>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const flight = useRef<AbortController>(undefined)
  const view = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const scrollTarget = useRef<ScrollTarget>(undefined)
  const trimmed = reason.trim()
  const validReason = trimmed.length > 0 && Array.from(trimmed).length <= 500

  useLayoutEffect(() => {
    heading.current?.focus()
    return () => flight.current?.abort()
  }, [])

  useLayoutEffect(() => {
    const container = view.current
    const target = scrollTarget.current
    scrollTarget.current = undefined
    if (!container || !target) return
    if (target === 'latest') {
      container.scrollTop = container.scrollHeight
      container.focus({ preventScroll: true })
      return
    }
    const anchor = container.querySelector(`[data-seq="${target.seq}"]`)
    if (anchor) container.scrollTop += anchor.getBoundingClientRect().top - container.getBoundingClientRect().top - target.offset
  }, [timeline])

  async function read(input: { reason: string } | { review_id: string; before_seq: number }) {
    if (flight.current || unavailable) return
    const controller = new AbortController()
    const { signal } = controller
    flight.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await directMessagesApi.moderationView(school, conversation.id, input, signal)
      if (signal.aborted) return
      if (result.id !== conversation.id || ('review_id' in input && result.review_id !== input.review_id)) throw new Error('查阅记录不一致')
      const container = view.current
      if (container) {
        const top = container.getBoundingClientRect().top
        const anchor = Array.from(container.querySelectorAll<HTMLElement>('[data-seq]')).find(row => row.getBoundingClientRect().bottom > top)
        if (anchor?.dataset.seq) scrollTarget.current = { seq: anchor.dataset.seq, offset: anchor.getBoundingClientRect().top - top }
      } else {
        scrollTarget.current = 'latest'
      }
      setTimeline(current => ({ ...result, participants: result.participants ?? current?.participants,
        messages: mergeMessages(current?.messages ?? [], result.messages),
      }))
      setReason('')
    } catch (cause) {
      if (signal.aborted) return
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
        setTimeline(undefined)
        setReason('')
        setUnavailable(true)
        setError('当前会话或查阅授权已失效，请关闭查阅后重新查询。')
      } else {
        setError('消息加载失败，请重试。')
      }
    } finally {
      if (!signal.aborted) {
        flight.current = undefined
        setBusy(false)
      }
    }
  }

  const people = timeline?.participants ?? participantsOf(conversation)
  const renderedConversation = { ...conversation, participants: timeline?.participants ?? conversation.participants }
  const older = timeline?.next_before_seq
  return <>
    <header className="dm-mod__heading">
      <div>
        <h2 ref={heading} tabIndex={-1}><ConversationIdentity conversation={renderedConversation} /></h2>
        <p className="dm-mod__quiet">{schoolLabel(conversation)} · {conversation.kind === 'official' ? '管理号会话' : '普通会话'} · 会话 ID {conversation.id}</p>
        <p className="dm-mod__quiet">昵称与头像来自当前资料</p>
      </div>
      <Button onClick={onClose}><span className="dm-mod__close-label">关闭查阅</span><span className="dm-mod__back-label">返回会话列表</span></Button>
    </header>
    {error && <div className="dm-mod__body"><Alert type="error" title={error} /></div>}
    {!timeline && !unavailable && <div className="dm-mod__gate">
      <h2>填写查阅事由</h2>
      <p className="dm-mod__quiet">提交后显示当前可查阅的消息。事由和每页查阅都会记录到操作审计。</p>
      <form onSubmit={event => { event.preventDefault(); if (validReason) void read({ reason: trimmed }) }}>
        <label className="dm-mod__field">查阅事由
          <Input.TextArea rows={3} value={reason} placeholder="填写关联工单或本次核查目的（1–500 字）" onChange={event => setReason(event.target.value)} />
        </label>
        {trimmed && !validReason && <p role="status">查阅事由最多 500 字。</p>}
        <div><Button type="primary" htmlType="submit" disabled={!validReason} loading={busy}>{error ? '重试查阅' : '记录事由并查阅'}</Button></div>
      </form>
    </div>}
    {timeline && <>
      <p className="dm-mod__audit" role="status">本次查阅已记录 · 正文仅供监管核查</p>
      <div className="dm-mod__timeline" ref={view} tabIndex={0} role="region" aria-label="消息时间线">
        {older && <div className="dm-mod__older"><Button loading={busy} onClick={() => void read({ review_id: timeline.review_id, before_seq: older })}>
          {error ? '重试加载更早消息' : '查阅更早消息'}
        </Button></div>}
        {!timeline.messages.length && <p>当前范围内没有可查阅的消息</p>}
        {timeline.messages.map((message, index, messages) => {
          const [date, time] = formatAdminDateTime(message.created_at).split(' ')
          const previous = messages[index - 1]
          return <div key={message.seq}>
            {(!previous || formatAdminDateTime(previous.created_at).split(' ')[0] !== date) && <div className="dm-mod__day">{date}</div>}
            <MessageBubble message={message} people={people} time={time ?? date} />
          </div>
        })}
      </div>
    </>}
  </>
}
