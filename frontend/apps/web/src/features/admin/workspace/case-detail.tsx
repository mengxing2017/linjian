import { EmojiText } from '../../../shared/emoji/emoji-text'
import { useSchoolPermission } from './permissions-context'
import { useRef, useState } from 'react'
import { Alert, Button, Descriptions, Form, Input, Select, Space } from 'antd'
import { workspace, ApiError, type CaseManagementView, type ResolveCaseInput } from './api'
import type { RecordDetailProps } from './record-list'
import { CaseStateTag, reportReasonLabels } from './case-columns'
import { CommentOriginal } from './comment-original'
import { CasePostOriginalDisclosure, casePostId } from './case-post-original'
import { ReviewImage } from './review-image'
import { formatAdminDateTime } from '../../../shared/format-date'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { useDialogs } from '../../../shared/use-dialogs'

export function CaseDetail({ school, record, reload, refresh }: RecordDetailProps<CaseManagementView> & { school: string; refresh: () => Promise<void> }) {
  const can = useSchoolPermission()
  const postId = casePostId(record, school)
  const [form] = Form.useForm<Omit<ResolveCaseInput, 'revision'>>()
  const [busy, setBusy] = useState(false)
  const [showComment, setShowComment] = useState(false)
  const dialogs = useDialogs()
  const canReadComment = can('content.case.read') && can('content.comment.read')
  const current = canReadComment ? record.comment_current : undefined
  const selectedState = Form.useWatch('state', form)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [resolvedRevision, setResolvedRevision] = useState<number>()
  const written = resolvedRevision === record.revision
  const pending = useRef(false)
  const capture = useOperationScope(`${school}:${record.id}`)
  const refreshResult = () => {
    const active = capture()
    return refreshAfterWrite(async () => { await refresh(); return reload() }, () => { if (active()) setError('案件已处理，结果刷新失败，请重试刷新') })
  }
  const save = async (values: Omit<ResolveCaseInput, 'revision'>, action?: 'hide' | 'delete') => {
    if (pending.current || written || busy || conflict) return
    const active = capture()
    pending.current = true
    setBusy(true); setError('')
    try {
      if (action) {
        if (!current || current.deleted || values.state !== 'resolved' || !can('content.comment.read') ||
          !can(action === 'hide' ? 'content.comment.visibility' : 'content.comment.delete')) return
        const confirmed = await dialogs.confirm(action === 'delete' ? '删除后该评论对小程序所有用户不可见，且无法恢复。确认删除并结案？' : '隐藏后该评论对小程序所有用户不可见。确认隐藏并结案？')
        if (!confirmed || !active()) return
      }
      await workspace.resolveCase(school, record.id, {
        ...values, revision: record.revision, ...(action && current ? { comment_action: action, comment_revision: current.revision } : {}),
      })
      if (!active()) return
      setResolvedRevision(record.revision)
      notifySuccess('案件已处理')
      await refreshResult()
    } catch (cause) {
      if (!active()) return
      if (cause instanceof ApiError && cause.status === 409) setConflict(true)
      setError(cause instanceof Error ? cause.message : '处理失败')
    } finally { pending.current = false; if (active()) setBusy(false) }
  }
  return <>
    {dialogs.contextHolder}
    <Descriptions title="基本信息" column={1} bordered items={[
      { key: 'title', label: '内容概览 / 名称', children: record.kind === 'report' ? <div>
        <EmojiText text={record.post_display_label || '举报内容不可用'} segments={record.post_display_label_segments} />
        {postId && can('content.case.read') && can('content.post.read')
          ? <CasePostOriginalDisclosure key={`${school}:${postId}`} school={school} postId={postId} />
          : <div>{record.school_id !== school ? '帖子原文不可用' : postId ? '无权限查看帖子原文' : '未关联帖子'}</div>}
      </div> : record.title },
      { key: 'reporter', label: '举报人', children: record.reporter_name },
      { key: 'school', label: '学校', children: record.school_name },
      { key: 'state', label: '处理状态', children: <CaseStateTag state={record.state} /> },
      { key: 'created', label: '举报时间', children: formatAdminDateTime(record.created_at) },
      { key: 'handled', label: '处理时间', children: formatAdminDateTime(record.handled_at, '—') },
      { key: 'id', label: '记录 ID', children: record.id },
    ]} />
    {record.state !== 'open' && !record.handled_at && <Alert type="info" title="历史记录未留存处理时间" />}
    <section className="detail-section">
      <h3>{record.kind === 'feedback' ? '反馈内容' : '举报原因'}</h3>
      {record.reason_category && <p>{reportReasonLabels[record.reason_category]}</p>}
      {record.content && <p className="review-full-text">{record.content}</p>}
      {record.comment_id && <>
        <p>评论 ID {record.comment_id}</p>
        {canReadComment && record.comment_evidence && <>
          <h3>举报时的评论快照</h3>
          <p className="review-full-text">{record.comment_evidence.content}</p>
          <p>采集时间 {formatAdminDateTime(record.comment_evidence.captured_at)} · 版本 {record.comment_evidence.revision}</p>
        </>}
        {current && <p>当前状态 {current.deleted ? '已删除' : current.visibility === 'hidden' ? '已隐藏' : '显示中'} · 版本 {current.revision}</p>}
        {canReadComment && <Button onClick={() => setShowComment(!showComment)}>{showComment ? '收起评论' : '查看评论'}</Button>}
        {showComment && canReadComment && <CommentOriginal key={current?.revision} school={school} id={record.comment_id} />}
      </>}
      {record.contact && <p>联系方式：{record.contact}</p>}
      <Space wrap>{record.images.map((source, index) => <ReviewImage key={source} school={school} source={source} index={index} attachmentLabel="反馈附件" />)}</Space>
      {record.resolution && <><h3>处理说明</h3><p className="review-full-text">{record.resolution}</p></>}
      {error && <Alert type={written ? 'warning' : 'error'} title={error} />}
      {conflict && <Alert type="warning" title="案件已发生变化，草稿已保留，请重新加载后再处理" action={<Button loading={busy} onClick={async () => {
        setBusy(true)
        try { if (await reload()) { setConflict(false); setError('') } } finally { setBusy(false) }
      }}>重新加载案件</Button>} />}
      {written && <Button loading={busy} onClick={() => void refreshResult()}>重试刷新</Button>}
      {can('content.case.resolve') && record.state === 'open' && <Form form={form} layout="vertical" onFinish={values => void save(values)} disabled={written || busy || conflict}>
        <Form.Item name="resolution" label="处理说明" rules={[{ required: true, whitespace: true, message: '请填写处理说明' }, { max: 2000 }]}><Input.TextArea rows={4} maxLength={2000} /></Form.Item>
        <Form.Item name="state" label="处理结果" rules={[{ required: true, message: '请选择处理结果' }]}><Select style={{ width: '100%' }} options={[{ value: 'resolved', label: '已处理' }, { value: 'dismissed', label: '已驳回' }]} /></Form.Item>
        <Space wrap>
          <Button type="primary" htmlType="submit" loading={busy} disabled={written || busy || conflict}>{record.comment_id ? '记录结论' : '保存'}</Button>
          {can('content.comment.read') && current && !current.deleted && <>
            {can('content.comment.visibility') && current.visibility === 'visible' && <Button disabled={written || busy || conflict || selectedState !== 'resolved'} onClick={() => { void form.validateFields().then(values => save(values, 'hide'), () => undefined) }}>隐藏并结案</Button>}
            {can('content.comment.delete') && <Button danger disabled={written || busy || conflict || selectedState !== 'resolved'} onClick={() => { void form.validateFields().then(values => save(values, 'delete'), () => undefined) }}>删除并结案</Button>}
          </>}
        </Space>
      </Form>}
    </section>
  </>
}
