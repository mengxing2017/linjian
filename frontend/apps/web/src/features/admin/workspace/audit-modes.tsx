import { useRef, useState } from 'react'
import { QuestionCircleOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Select, Space, Tooltip } from 'antd'
import { workspace, type School } from './api'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'

const options = [
  { value: 'manual', label: '人工审核' },
  { value: 'auto', label: '自动审核（自动通过）' },
]
export function AuditModeFields({ disabled = false, fluid = false }: { disabled?: boolean; fluid?: boolean }) {
  return (
    <>
      <Form.Item name={['config', 'post_audit_mode']} label="帖子审核模式">
        <Select aria-label="帖子审核模式" disabled={disabled} style={fluid ? undefined : { minWidth: 220 }} popupMatchSelectWidth={false} options={options} />
      </Form.Item>
      <Form.Item name={['config', 'comment_audit_mode']} label="评论审核模式">
        <Select aria-label="评论审核模式" disabled={disabled} style={fluid ? undefined : { minWidth: 220 }} popupMatchSelectWidth={false} options={options} />
      </Form.Item>
    </>
  )
}
export function AuditModes({ school, canEdit }: { school: School; canEdit: boolean }) {
  const q = useQuery({
    queryKey: ['linjian', 'audit-policy', school.id],
    queryFn: ({ signal }) => workspace.schoolProfiles.detail(school.id, signal),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  return (
    <Space orientation="vertical" className="full-width">
      {q.error && <Alert type="error" title={q.error.message} />}
      {q.data && (
        <ModeForm
          key={`${q.data.id}:${q.data.revision}`}
          school={q.data}
          canEdit={canEdit}
          onSaved={() => notifySuccess('审核模式已保存')}
          reload={async () => {
            await q.refetch({ throwOnError: true })
          }}
        />
      )}
    </Space>
  )
}
function ModeForm({
  school,
  canEdit,
  reload,
  onSaved,
}: {
  school: School
  canEdit: boolean
  reload: () => Promise<void>
  onSaved: () => void
}) {
  const cache = useQueryClient()
  const capture = useOperationScope(school.id)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [written, setWritten] = useState(false)
  const disabled = written || !canEdit || school.status !== 'normal' || busy || conflict
  return (
    <Form
      layout="inline"
      initialValues={{
        config: {
          post_audit_mode: school.config.post_audit_mode === 'auto' ? 'auto' : 'manual',
          comment_audit_mode: school.config.comment_audit_mode === 'auto' ? 'auto' : 'manual',
        },
      }}
      onFinish={async (values: { config: School['config'] }) => {
        if (disabled || pending.current) return
        const active = capture()
        pending.current = true
        setBusy(true)
        setError('')
        try {
          await workspace.schoolProfiles.update(school.id, {
            name: school.name,
            revision: school.revision,
            config: values.config,
          })
          if (!active()) return
          setWritten(true)
          onSaved()
          await refreshAfterWrite(async () => {
            await cache.invalidateQueries({ queryKey: ['schools'] })
            await cache.invalidateQueries({ queryKey: ['linjian', 'school-management'] })
            await cache.invalidateQueries({ queryKey: ['linjian', 'post-reviews', school.id] })
            await reload()
          }, () => { if (active()) setError('审核模式已保存，列表刷新失败，请重新加载审核模式') })
        } catch (e) {
          if (!active()) return
          setError((e as Error).message)
          if (e && typeof e === 'object' && 'status' in e && e.status === 409) setConflict(true)
        } finally {
          pending.current = false
          if (active()) setBusy(false)
        }
      }}
    >
      <AuditModeFields disabled={disabled} />
      <Tooltip
        title="仅影响之后的新投稿及内容编辑，已有审核状态不变。自动审核在基础校验后直接通过并展示。"
        trigger={['hover', 'focus', 'click']}
      >
        <Button type="text" icon={<QuestionCircleOutlined />} aria-label="审核模式说明" />
      </Tooltip>
      {error && <Alert type={written ? 'warning' : 'error'} title={error} />}
      {written && error && <Button onClick={() => void refreshAfterWrite(reload, () => setError('审核模式已保存，列表刷新失败，请重新加载审核模式'))}>重新加载审核模式</Button>}
      {conflict && (
        <Space>
          <Alert type="warning" title="学校配置已变更，选择已保留，请重新加载后核对。" />
          <Button onClick={() => void reload()}>重新加载审核模式</Button>
        </Space>
      )}
      {canEdit && (
        <Button htmlType="submit" type="primary" disabled={disabled} loading={busy}>
          保存审核模式
        </Button>
      )}
    </Form>
  )
}
