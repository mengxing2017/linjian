import { RequiredLabel } from '../../../shared/required-label'
import { useId } from 'react'
import { Alert, Button, Card, Descriptions, Drawer, Input, Skeleton, Table } from 'antd'
import { formatLocalDateTime } from '../../../shared/format-date'
import type { SchoolChangeRequest } from './api'
import { DocumentPreview } from './document-preview'
import { StatusTag } from './school-change-queue'

export type ReviewDetail = { id: string } & (
  { kind: 'loading' } | { kind: 'ready'; request: SchoolChangeRequest } | { kind: 'error'; message: string; retry: boolean }
)

const blockerLabels: Record<string, string> = { account_unavailable: '账号不可用', school_unavailable: '目标学校停用', source_changed: '来源学校已变化', role_conflict: '存在学校管理角色', document_unavailable: '暂时无法查看材料', target_member_revoked: '申请人在目标学校的成员资格已被撤销，请先核实是否允许其重新加入', relationship_required: '旧申请未声明在读或新生关系，请告知申请人撤回重提' }

export function canReview(request: SchoolChangeRequest, reviewerId: string, approve: boolean) {
  return request.status === 'pending' && request.account_id !== reviewerId && (!approve || !request.blocked_reasons.length)
}

function FullTime({ value }: { value: string }) {
  return <time dateTime={value} title={value}>{formatLocalDateTime(value)}</time>
}

export function SchoolChangeReviewDrawer({ detail, reviewerId, busy, reason, preview, onReason, onPreview, onClose, onClosed, onRetry, onConfirm }: {
  detail: ReviewDetail | undefined; reviewerId: string; busy: boolean; reason: string; preview: string
  onReason: (value: string) => void; onPreview: (value: string) => void; onClose: () => void; onClosed: () => void
  onRetry: (id: string) => void; onConfirm: (approve: boolean) => void
}) {
  const fieldId = useId()
  const request = detail?.kind === 'ready' ? detail.request : undefined
  const pending = request?.status === 'pending'
  const self = request?.account_id === reviewerId
  return <Drawer className="school-change-drawer" open={!!detail} size="min(640px, 100vw)" destroyOnHidden
    title={<><span>申请详情 </span>{request && <><StatusTag status={request.status} /><p className="school-change-account">申请人账号：{request.account_id}</p></>}</>}
    closable={false} mask={{ closable: !busy }} keyboard={!busy} onClose={onClose} afterOpenChange={open => { if (!open) onClosed() }}
    extra={<Button disabled={busy} onClick={onClose}>关闭详情</Button>}
    footer={request && pending && <div className="school-change-toolbar"><span>提交前需要二次确认</span><div className="school-change-filter-actions">
      <Button danger disabled={busy || !reason.trim() || !canReview(request, reviewerId, false)} onClick={() => onConfirm(false)}>驳回</Button>
      <Button type="primary" disabled={busy || !reason.trim() || !canReview(request, reviewerId, true)} onClick={() => onConfirm(true)}>批准并换校</Button>
    </div></div>}>
    {detail?.kind === 'loading' && <div role="status" aria-label="正在读取申请详情"><Skeleton active /></div>}
    {detail?.kind === 'error' && <Alert type="error" showIcon title={detail.message} action={detail.retry && <Button onClick={() => onRetry(detail.id)}>重试详情</Button>} />}
    {request && <>
      <Card size="small" title="申请信息">
        <Alert type="info" title={`${request.from_school_name} → ${request.to_school_name}`} />
        <Descriptions column={{ xs: 1, sm: 2 }} items={[
          { key: 'submitted', label: '提交时间', children: <FullTime value={request.submitted_at} /> },
          { key: 'deadline', label: '审核截止', children: <FullTime value={request.review_due_at} /> },
          { key: 'relationship', label: '声明学生关系', children: request.student_relationship === 'enrolled' ? '在读' : request.student_relationship === 'new_student' ? '新生' : '旧申请未声明' },
          { key: 'version', label: '申请版本', children: request.revision },
          { key: 'name', label: '声明姓名', children: request.declared_student_name || '已清理' },
          { key: 'number', label: '学生编号', children: request.declared_student_number || '未填写或已清理' },
          { key: 'reason', label: '申请原因', span: 'filled', children: request.reason || '已清理' },
        ]} />
      </Card>
      <Card size="small" title="证明材料">
        {request.documents.length ? <>
          <p className="school-change-muted">按需打开材料，仅用于本次换校核验。</p>
          <div className="school-change-filter-actions">{request.documents.map((document, index) => <Button key={document.id} disabled={busy || !document.available} aria-expanded={document.available ? preview === document.id : undefined}
            onClick={() => onPreview(preview === document.id ? '' : document.id)}>{`${!document.available ? '材料暂不可查看' : preview === document.id ? '关闭证明材料' : '查看证明材料'} ${index + 1}`}</Button>)}</div>
          {preview && <DocumentPreview key={`${request.id}:${preview}`} request={request.id} document={preview} />}
        </> : <span>无可查看的证明材料。</span>}
      </Card>
      {request.review_guidance && <Alert type="info" showIcon title={request.review_guidance} />}
      {!!request.blocked_reasons.length && <Alert type="warning" showIcon title={request.blocked_reasons.map(code => blockerLabels[code] || code).join('；')} />}
      {self && <Alert type="warning" showIcon title="不能审核本人申请" />}
      {pending ? <Card size="small" title="审核处理">
        <div className="school-change-reason"><label htmlFor={fieldId}><RequiredLabel>审核结论或驳回原因</RequiredLabel></label>
          <Input.TextArea id={fieldId} autoSize={{ minRows: 3, maxRows: 6 }} aria-describedby={`${fieldId}-hint`} aria-required maxLength={500} showCount value={reason} disabled={busy || self}
            placeholder="批准请填写核验结论；驳回请填写申请人可理解的原因。" onChange={event => onReason(event.target.value)} />
          <span id={`${fieldId}-hint`} className="school-change-muted">必填，请勿复制证件个人信息。</span>
        </div>
      </Card> : <Card size="small" title="处理结果">
        {request.result_reason || request.result_reason_code || '—'}
        {request.result_reason_code === 'review_timeout' && <Alert type="info" showIcon title="系统因超期未审核自动驳回，并非人工判定材料不合格；申请人可重新申请。" />}
      </Card>}
      {request.history && <Card size="small"><details><summary>最近 100 条审核与材料访问记录</summary><Table size="small" rowKey="id" dataSource={request.history} pagination={false} scroll={{ x: 480 }} columns={[
        { title: '动作', dataIndex: 'action' }, { title: '操作人', dataIndex: 'actor_id', render: value => value || '系统' },
        { title: '原因码', dataIndex: 'reason_code' }, { title: '时间', dataIndex: 'created_at', render: value => <FullTime value={value} /> },
      ]} /></details></Card>}
    </>}
  </Drawer>
}
