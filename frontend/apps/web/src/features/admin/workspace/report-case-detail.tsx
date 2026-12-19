import { useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input, Modal, Select, Space, Tag } from 'antd'
import { formatAdminDateTime } from '../../../shared/format-date'
import { EmojiText } from '../../../shared/emoji/emoji-text'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { ApiError, reportWorkbench, type ReportAction, type ReportDispositionInput, type ReportReason, type ReportWorkbenchCase } from './api'
import { CasePostOriginalDisclosure } from './case-post-original'
import { ReviewImage } from './review-image'

const actions: Record<ReportAction, string> = {
  take_post_offline: '下架并结案', hide_comment: '隐藏并结案', delete_target: '删除并结案',
  uphold_no_action: '确认成立，不再处置', dismiss: '驳回举报',
}
export const reportReasonLabels = { spam: '广告引流', harassment: '骚扰', privacy: '隐私泄露', other: '其他', no_violation: '未发现违规', insufficient_evidence: '证据不足' }
export const reportStateLabels = { open: '待处理', resolved: '成立', dismissed: '驳回' }
export const targetStatusLabels = { visible: '可见', hidden: '已隐藏', offline: '已下架', deleted: '已删除' }
const order: ReportAction[] = ['take_post_offline', 'hide_comment', 'delete_target', 'uphold_no_action', 'dismiss']
const contentAction = (action: ReportAction) => action !== 'uphold_no_action' && action !== 'dismiss'
const impact = (action: ReportAction, isPost: boolean) => ({
  take_post_offline: '帖子下架后不再公开展示。',
  hide_comment: '评论隐藏后不再向普通用户展示，不会改变原有审核状态。',
  delete_target: isPost ? '删除帖子会连带删除评论，不会自动结清评论举报。此操作不可恢复。' : '删除只作用于被举报的评论，不会删除所属帖子。此操作不可恢复。',
  uphold_no_action: '只记录举报成立，不改变内容。请说明为何不再处置。',
  dismiss: '只记录驳回，不会改变或恢复内容，也不会结清其他举报。',
})[action]

type Props = {
  record: ReportWorkbenchCase; reload: () => Promise<void>
  refreshResult: (advance: boolean, summary: string) => Promise<void>; selectRelated?: () => void
}

export function ReportCaseDetail({ record, reload, refreshResult, selectRelated }: Props) {
  const capture = useOperationScope(`${record.school_id}:${record.id}`)
  const [action, setAction] = useState<ReportAction>()
  const [draftAction, setDraftAction] = useState<ReportAction>()
  const [reason, setReason] = useState<ReportReason>()
  const [note, setNote] = useState('')
  const [ack, setAck] = useState(false)
  const [advance, setAdvance] = useState(false)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [unknown, setUnknown] = useState<ReportDispositionInput>()
  const [receipt, setReceipt] = useState<{ advance: boolean; summary: string }>()
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [paused, setPaused] = useState(false)
  const pending = useRef(false)
  const reviewed = useRef<{ case_revision: number; target_revision?: number } | undefined>(undefined)
  const isPost = record.target_type === 'post'
  const target = record.target
  const closed = record.state !== 'open'
  const noteRequired = action === 'delete_target' || action === 'uphold_no_action' || reason === 'other'
  const reasons: ReportReason[] = action === 'dismiss' ? ['no_violation', 'insufficient_evidence', 'other'] : ['spam', 'harassment', 'privacy', 'other']

  const finishRefresh = async (result: { advance: boolean; summary: string }) => {
    const active = capture()
    try { await refreshResult(result.advance, result.summary); if (active()) setNeedsRefresh(false) }
    catch { if (active()) setNeedsRefresh(true) }
  }
  const send = async (input: ReportDispositionInput) => {
    if (pending.current || receipt) return
    const active = capture()
    pending.current = true
    setBusy(true); setError('')
    try {
      const result = await reportWorkbench.dispose(record.school_id, record.id, input)
      if (!active()) return
      const summary = result.effect ? targetStatusLabels[result.effect.after] : `${reportStateLabels[result.state]}，未改动内容`
      const saved = { advance, summary: `本案已结案 · ${summary}` }
      setReceipt(saved); setUnknown(undefined); setAction(undefined)
      await finishRefresh(saved)
    } catch (cause) {
      if (!active()) return
      if (cause instanceof ApiError && cause.status === 409) {
        setAction(undefined); setUnknown(undefined); setConflict(true)
      } else if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) {
        setUnknown(undefined)
        if (cause.status === 401 || cause.status === 403) {
          setAction(undefined); setPaused(true)
          setError('登录或处置权限已变更，请重新加载')
        } else setError(cause.message)
      } else {
        setAction(undefined); setUnknown(input)
      }
    } finally {
      pending.current = false
      if (active()) setBusy(false)
    }
  }
  const submit = () => {
    if (!action || !reason || !reviewed.current || (noteRequired && !note.trim()) || (action === 'delete_target' && !ack)) return
    if (!record.allowed_actions.includes(action) || (contentAction(action) && !target)) {
      setAction(undefined); setConflict(true)
      return
    }
    void send({ action, reason_code: reason, note: note.trim(), ...reviewed.current, request_id: crypto.randomUUID() })
  }
  const reloadConflict = async () => {
    const active = capture()
    setBusy(true)
    try { await reload(); if (active()) { setConflict(false); setError('') } }
    catch { if (active()) setError('重新加载失败，请重试') }
    finally { if (active()) setBusy(false) }
  }
  const openAction = (next: ReportAction) => {
    reviewed.current = { case_revision: record.revision, ...(contentAction(next) && target ? { target_revision: target.revision } : {}) }
    if (draftAction !== next) { setReason(undefined); setNote('') }
    setDraftAction(next); setAction(next); setAck(false); setError('')
  }
  const historical = record.disposition

  return <>
    <header className="report-card-header">
      <Space wrap><Tag>{isPost ? '帖子' : '评论'}</Tag><Tag color={closed ? 'default' : 'gold'}>{reportStateLabels[record.state]}</Tag></Space>
      <h2><EmojiText text={target?.title || `${isPost ? '帖子' : '评论'}举报`} /></h2>
      <p className="report-muted">{record.reporter_name || '未知举报人'} · {formatAdminDateTime(record.created_at)} · {record.id}</p>
    </header>
    <div className="report-detail-body">
      {conflict && <Alert type="warning" title="当前举报或内容已变化，未执行处置。草稿已保留，请刷新后重新确认。" action={<Button loading={busy} onClick={() => void reloadConflict()}>重新加载</Button>} />}
      {unknown && <Alert type="warning" title="未收到响应，暂无法确认处理结果" description="重试将沿用原请求，不重复执行已提交的处置。" action={<Button loading={busy} onClick={() => void send(unknown)}>重试原请求</Button>} />}
      {receipt && needsRefresh && <Alert type="warning" title="已结案，刷新失败" action={<Button onClick={() => void finishRefresh(receipt)}>重试刷新</Button>} />}
      {error && !action && <Alert type="error" title={error} />}
      {!paused && <div className="report-evidence-grid">
        <section aria-label="举报证据"><h3>举报证据</h3>
          {record.reason_category && <Tag>{reportReasonLabels[record.reason_category]}</Tag>}
          <p className="review-full-text"><EmojiText text={record.content || '未填写说明'} /></p>
          {record.comment_evidence ? <>
            <p className="report-muted">举报时评论 · {formatAdminDateTime(record.comment_evidence.captured_at)}</p>
            <p className="review-full-text"><EmojiText text={record.comment_evidence.content} /></p>
            {target && target.revision !== record.comment_evidence.revision && <p>评论在举报后已变更，请同时核对当前内容。</p>}
          </> : <p className="report-muted">{isPost ? '举报时帖子原文未留存' : '无可查看的评论快照'}</p>}
          <Space wrap>{record.images.map((source, index) => <ReviewImage key={index} school={record.school_id} source={source} index={index} attachmentLabel="举报附件" />)}</Space>
        </section>
        <section aria-label="当前内容"><h3>当前内容</h3>
          {!target ? <p>内容不可查看或原文不可用。</p> : <>
            <Tag>{targetStatusLabels[target.status]}</Tag>
            <p className="review-full-text"><EmojiText text={target.content || (target.status === 'deleted' ? '原内容已删除' : '原文为空')} /></p>
            {target.parent_title && <p className="report-muted"><EmojiText text={`所属帖子：${target.parent_title}`} /></p>}
            {isPost && target.status !== 'deleted' && record.post_id && <CasePostOriginalDisclosure school={record.school_id} postId={record.post_id} />}
          </>}
        </section>
      </div>}
      {!paused && <><section><h3>同目标举报</h3><p>{record.related_open_count ? `另有 ${record.related_open_count} 条待处理；本次只处理当前举报。` : '没有其他待处理举报。'}</p>
        {record.related_open_count > 0 && selectRelated && <Button type="link" onClick={selectRelated}>筛选关联举报</Button>}
      </section>
      <section><h3>处置记录</h3>
        {historical ? <><p>{historical.effect ? targetStatusLabels[historical.effect.after] : historical.action ? '未改动内容' : '内容处置详情未授权'} · {reportReasonLabels[historical.reason_code]} · {record.handled_by_name || '处理人未留存'} · {formatAdminDateTime(historical.handled_at)}</p>
          {historical.note && <p className="review-full-text">{historical.note}</p>}
        </> : closed ? <><p>{record.handled_at ? formatAdminDateTime(record.handled_at) : '处理时间未留存'} · {record.handled_by_name || '处理人未留存'} · 系统动作未留存</p>{record.resolution && <p className="review-full-text">{record.resolution}</p>}</> : <>
          <p>尚无本案处置记录。</p>
          {record.latest_content_action?.status && <p>最近的内容处置：{targetStatusLabels[record.latest_content_action.status]} · {record.latest_content_action.handled_by_name || '处理人未留存'} · {formatAdminDateTime(record.latest_content_action.handled_at)}</p>}
        </>}
      </section></>}
    </div>
    {!closed && !receipt && !paused && <footer className="report-detail-actions"><h3>处置与结案</h3>
      {record.allowed_actions.length ? <Space wrap>
        {order.filter(value => record.allowed_actions.includes(value)).map(value => <Button key={value} type={value === 'take_post_offline' || value === 'hide_comment' ? 'primary' : 'default'} danger={value === 'delete_target'} disabled={Boolean(conflict || unknown || busy)} onClick={() => openAction(value)}>{actions[value]}</Button>)}
        <Button disabled={Boolean(unknown || busy)} onClick={() => setPaused(true)}>暂不处理</Button>
      </Space> : <p>当前权限只允许查看。</p>}
    </footer>}
    {!closed && paused && <footer className="report-detail-actions"><Button onClick={() => { setPaused(false); void reloadConflict() }}>重新查看举报</Button></footer>}
    <Modal title={action && actions[action]} open={Boolean(action)} onCancel={() => { if (!busy) { setAction(undefined); setError('') } }} onOk={submit}
      okText={action === 'delete_target' ? '确认删除并结案' : '确认结案'} cancelText="取消" confirmLoading={busy} mask={{ closable: !busy }}
      okButtonProps={{ danger: action === 'delete_target', disabled: !reason || (noteRequired && !note.trim()) || (action === 'delete_target' && !ack) }}>
      {action && <div className="report-decision-form">
        <p>{target?.title || `${isPost ? '帖子' : '评论'}举报`} · {record.id}</p>
        <Alert type={action === 'delete_target' ? 'warning' : 'info'} title={impact(action, isPost)} />
        {error && <Alert type="error" title={error} />}
        <label>处理原因<Select aria-label="处理原因" value={reason} placeholder="请选择" disabled={busy} onChange={setReason} options={reasons.map(value => ({ value, label: reportReasonLabels[value] }))} /></label>
        <label>内部说明（{noteRequired ? '必填' : '选填'}）<Input.TextArea value={note} maxLength={2000} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
        {action === 'delete_target' && <Checkbox checked={ack} disabled={busy} onChange={event => setAck(event.target.checked)}>我了解删除影响，确认继续</Checkbox>}
        <Checkbox checked={advance} disabled={busy} onChange={event => setAdvance(event.target.checked)}>完成后查看下一条待处理举报</Checkbox>
      </div>}
    </Modal>
  </>
}
