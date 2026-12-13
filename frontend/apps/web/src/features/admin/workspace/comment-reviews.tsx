import { EmojiText } from '../../../shared/emoji/emoji-text'
import { useSchoolPermission } from './permissions-context'
import { useState } from 'react'
import { Alert, Button, Select, Space, Tag } from 'antd'
import { workspace, type School } from './api'
import { formatAdminDateTime } from '../../../shared/format-date'
import { label } from '../../../shared/label'
import { useDialogs } from '../../../shared/use-dialogs'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { RecordBody, RecordInformation, RecordList, recordTitleColumn, type RecordDetailProps } from './record-list'
import { states, stateLabel } from './state-label'

export function CommentReviews({ school, refresh }: { school: School; refresh: () => Promise<void> }) {
  const [status, setStatus] = useState('')
  const [visibility, setVisibility] = useState('')
  return <RecordList school={school.id} resource="comments" scrollWidth={1330}
    status={status} onStatusChange={setStatus} extraQuery={visibility ? { visibility } : {}}
    filters={change => <Space><Select aria-label="审核状态" value={status} style={{ width: 150 }} onChange={change} options={[
      { value: '', label: '全部审核状态' },
      ...['pending', 'approved', 'rejected'].map(value => ({ value, label: states[value] })),
    ]} /><Select aria-label="显示状态" value={visibility} style={{ width: 150 }} onChange={value => { setVisibility(value); change(status) }} options={[
      { value: '', label: '全部显示状态' }, { value: 'visible', label: '正常' }, { value: 'hidden', label: '隐藏' },
    ]} /></Space>}
    columns={open => [recordTitleColumn(open, '所属帖子'),
      { title: '审核状态', key: 'status', width: 140, render: (_, row) => <Tag color={row.audit_status === 'approved' ? 'success' : row.audit_status === 'rejected' ? 'error' : 'processing'}>{stateLabel(row.audit_status)}</Tag> },
      { title: '显示状态', key: 'visibility', width: 100, render: (_, row) => <Tag>{row.visibility === 'hidden' ? '隐藏' : '正常'}</Tag> },
      { title: '内容', key: 'summary', width: 360, render: (_, row) => <p className="review-full-text">{<EmojiText text={label(row.content ?? row.body) || '—'} segments={row.content_segments} />}</p> },
      { title: '用户昵称', key: 'author', dataIndex: 'author_name', width: 160, ellipsis: true, render: value => label(value) || '—' },
    ]}
    detail={props => <CommentReviewDetail {...props} school={school} refresh={refresh} />}
  />
}

function CommentReviewDetail({ record, close, reload, school, refresh }: RecordDetailProps & { school: School; refresh: () => Promise<void> }) {
  const can = useSchoolPermission()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const dialogs = useDialogs()
  const disabled = busy || conflict || deleted || school.status !== 'normal' || record.deleted === true
  async function finishDeletion() {
    if (await refreshAfterWrite(refresh, () => setError('评论已删除，列表刷新失败，请重试刷新'))) close()
  }
  async function remove() {
    if (disabled || !can('content.comment.delete')) return
    setBusy(true)
    try {
      if (!await dialogs.confirm('确认删除这条评论？删除后无法恢复。')) return
      setError('')
      await workspace.deleteComment(school.id, { id: record.id, revision: Number(record.revision) })
      setDeleted(true)
      notifySuccess('评论已删除')
      await finishDeletion()
    } catch (error) {
      setError((error as Error).message)
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) setConflict(true)
    } finally { setBusy(false) }
  }
  async function decide(decision: string) {
    const reason = await dialogs.prompt('审核说明')
    if (reason === null) return
    setBusy(true)
    setError('')
    try {
      await workspace.mutate(school.id, `comments/${record.id}/moderation-decisions`, { revision: record.revision, decision, reason })
      notifySuccess('评论审核已保存')
      await refresh()
      close()
    } catch (error) {
      setError((error as Error).message)
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) setConflict(true)
    } finally {
      setBusy(false)
    }
  }
  async function setVisibility() {
    setBusy(true)
    setError('')
    try {
      await workspace.setCommentVisibility(school.id, record.id, {
        revision: Number(record.revision), visibility: record.visibility === 'hidden' ? 'visible' : 'hidden',
      })
      notifySuccess('评论显示状态已更新')
      await refresh()
      close()
    } catch (error) {
      setError((error as Error).message)
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) setConflict(true)
    } finally { setBusy(false) }
  }
  return <>
    {dialogs.contextHolder}
    <RecordInformation record={record} statusLabel="审核状态" extra={[
      { key: 'author', label: '用户昵称', children: label(record.author_name) || '—' },
      { key: 'visibility', label: '显示状态', children: record.visibility === 'hidden' ? '隐藏' : '正常' },
    ]} />
    <section className="detail-section">
      {error && <Alert type="error" showIcon title={error} />}
      {deleted && <Button loading={busy} onClick={() => {
        setBusy(true)
        void finishDeletion().finally(() => setBusy(false))
      }}>重试刷新</Button>}
      {conflict && <>
        <Alert type="warning" title="内容已变更，请重新加载并核对全文。" />
        <Button onClick={() => { void reload().then(success => { if (success) { setConflict(false); setError('') } }) }}>重新加载全文</Button>
      </>}
      <RecordBody record={{ ...record, visibility: null }} />
      <p>审核来源：{record.decision_source === 'automatic' ? '自动审核' : record.decision_source === 'human' ? '人工审核' : '待审核'} · {formatAdminDateTime(record.decided_at)}</p>
      <Button disabled={!can('content.comment.visibility') || disabled} loading={busy} onClick={() => void setVisibility()}>
        {record.visibility === 'hidden' ? '设为正常' : '隐藏评论'}
      </Button>
      <Space wrap>{['approved', 'rejected', 'pending'].map(decision => <Button type="link" danger={decision === 'rejected'} key={decision}
        disabled={!can('content.comment.review') || disabled} onClick={() => void decide(decision)}>{states[decision]}</Button>)}</Space>
      <Button danger disabled={!can('content.comment.delete') || disabled} loading={busy} onClick={() => void remove()}>删除评论</Button>
    </section>
  </>
}
