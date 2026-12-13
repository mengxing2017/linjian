import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Alert, App, Button } from 'antd'
import { schoolChanges, type SchoolChangeRequest, type SchoolChangeSummary } from './api'
import { initialFilters, QueueFilterForm, QueueList, statusLabels, type QueueFilters } from './school-change-queue'
import { canReview, SchoolChangeReviewDrawer, type ReviewDetail } from './school-change-review-drawer'
import './school-changes.css'

const initialQuery = { filters: initialFilters, page: 1, backtrack: false }
type QueueResult = { query: typeof initialQuery; rows: SchoolChangeSummary[]; more: boolean; error: string }

function errorMessage(failure: unknown, fallback: string) {
  return failure instanceof Error && failure.message ? failure.message : fallback
}

export function SchoolChanges({ reviewerId, accountId, onClearAccount }: { reviewerId: string; accountId?: string; onClearAccount?: () => void }) {
  const { modal } = App.useApp()
  const [query, setQuery] = useState(initialQuery)
  const [result, setResult] = useState<QueueResult>()
  const [detail, setDetail] = useState<ReviewDetail>()
  const [preview, setPreview] = useState('')
  const [reason, setReason] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)
  const detailRequest = useRef<AbortController>(null)
  const submitting = useRef(false)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement>(null)

  useEffect(() => () => { serial.current++; detailRequest.current?.abort() }, [])
  useEffect(() => {
    const controller = new AbortController()
    const { filters, page, backtrack } = query
    void schoolChanges.list({
      status: filters.status, page, account_id: accountId,
      created_from: filters.from ? new Date(`${filters.from}T00:00:00`).toISOString() : undefined,
      created_to: filters.to ? new Date(`${filters.to}T23:59:59.999`).toISOString() : undefined,
    }, controller.signal).then(response => {
      if (controller.signal.aborted) return
      if (backtrack && filters.status === 'pending' && page > 1 && !response.items.length) {
        setQuery(current => current === query ? { ...query, page: page - 1 } : current)
        return
      }
      setResult({ query, rows: response.items, more: response.page.has_more, error: '' })
    }).catch(failure => {
      if (!controller.signal.aborted) setResult({ query, rows: [], more: false, error: errorMessage(failure, '查询失败，请重试。') })
    })
    return () => controller.abort()
  }, [query, accountId])

  function refresh() {
    if (!submitting.current) setQuery(current => ({ ...current }))
  }
  function apply(filters: QueueFilters) {
    if (submitting.current) return
    setSuccess('')
    setQuery({ filters, page: 1, backtrack: false })
  }
  function closeDetail() {
    if (submitting.current) return
    serial.current++
    detailRequest.current?.abort()
    setDetail(undefined); setPreview(''); setReason('')
  }
  async function openDetail(id: string, event?: MouseEvent<HTMLElement>) {
    if (submitting.current) return
    if (event) opener.current = event.currentTarget
    detailRequest.current?.abort()
    const controller = new AbortController()
    detailRequest.current = controller
    const turn = ++serial.current
    setPreview(''); setReason(''); setDetail({ kind: 'loading', id })
    try {
      const request = await schoolChanges.detail(id, true, controller.signal)
      if (turn === serial.current && !controller.signal.aborted) setDetail({ kind: 'ready', id, request })
    } catch (failure) {
      if (turn === serial.current && !controller.signal.aborted) setDetail({ kind: 'error', id, retry: true, message: errorMessage(failure, '详情读取失败，请重试。') })
    }
  }
  async function review(request: SchoolChangeRequest, approve: boolean, conclusion: string, expected: number) {
    if (expected !== serial.current || submitting.current || !canReview(request, reviewerId, approve)) return
    const turn = ++serial.current
    submitting.current = true
    setBusy(true); setPreview(''); setSuccess('')
    try {
      const response = await (approve ? schoolChanges.approve(request, conclusion) : schoolChanges.reject(request, conclusion))
      if (turn !== serial.current) return
      submitting.current = false
      setBusy(false)
      closeDetail()
      setSuccess(response.status === 'approved' ? '申请已批准，学校归属已变更' : response.status === 'rejected' ? '申请已驳回' : `申请状态：${statusLabels[response.status]}`)
      setQuery(current => ({ ...current, backtrack: request.status === 'pending' && response.status !== 'pending' }))
    } catch (failure) {
      if (turn !== serial.current) return
      const conflict = typeof failure === 'object' && failure !== null && 'status' in failure && failure.status === 409
      const message = errorMessage(failure, '审核提交失败。')
      setReason('')
      setDetail({ kind: 'error', id: request.id, retry: true, message: conflict ? message : `${message} 请重新读取详情核对结果，勿直接重复提交。` })
    } finally {
      if (submitting.current && turn === serial.current) { submitting.current = false; setBusy(false) }
    }
  }
  function confirmReview(approve: boolean) {
    if (detail?.kind !== 'ready' || submitting.current) return
    const request = detail.request
    const conclusion = reason.trim()
    const expected = serial.current
    if (!conclusion || !canReview(request, reviewerId, approve)) return
    modal.confirm({
      title: approve ? `确认已核验申请人与「${request.to_school_name}」的学生关系？` : '确认驳回并告知原因？',
      content: approve ? '批准后，申请人的学校归属将变更。' : '申请将结束，请确认驳回原因清晰、便于申请人理解。',
      focusable: { autoFocusButton: 'cancel' },
      onOk: () => review(request, approve, conclusion, expected),
    })
  }
  const current = result?.query === query ? result : undefined
  return <div className="school-change-page">
    <Alert type="info" showIcon title="审核规则" description="仅接受目标学校在读或新生关系，不是全平台实名认证。禁止审核本人申请；超过截止时间未完成审核的申请由系统自动驳回。" />
    {accountId && <Alert type="info" showIcon title={<span className="school-change-account">当前仅查看账号 {accountId} 的换校申请，可切换状态查询历史结果。</span>}
      description={onClearAccount && <Button type="link" disabled={busy} onClick={onClearAccount}>查看全部账号</Button>} />}
    <QueueFilterForm disabled={busy} onApply={apply} />
    {success && <Alert type="success" showIcon title={<span role="status">{success}</span>} closable onClose={() => setSuccess('')} />}
    <QueueList filters={query.filters} rows={current?.rows ?? []} page={query.page} more={current?.more ?? false} loading={!current} busy={busy}
      error={current?.error ?? ''} refreshRef={refreshButton} onRefresh={refresh} onPage={page => { if (!submitting.current) setQuery(value => ({ ...value, page, backtrack: false })) }} onOpen={openDetail} />
    <SchoolChangeReviewDrawer detail={detail} reviewerId={reviewerId} busy={busy} reason={reason} preview={preview} onReason={setReason} onPreview={setPreview}
      onClose={closeDetail} onClosed={() => { if (opener.current?.isConnected) opener.current.focus(); else refreshButton.current?.focus() }} onRetry={openDetail} onConfirm={confirmReview} />
  </div>
}
