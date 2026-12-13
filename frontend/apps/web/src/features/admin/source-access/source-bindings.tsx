import { formatAdminDateTime } from '../../../shared/format-date'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Checkbox, Descriptions, Form, Input, Space, Tag, Typography } from 'antd'
import { sourceAccess, type SourceBinding } from './api'
import { notifySuccess } from '../../../shared/notify'
export function SourceBindings({
  school,
  readOnly = false,
}: {
  school: string
  readOnly?: boolean
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [form] = Form.useForm<Pick<SourceBinding, 'route_id' | 'active'>>()
  const q = useQuery({
    queryKey: ['linjian', 'source-bindings', school],
    queryFn: ({ signal }) => sourceAccess.bindings(school, signal),
  })
  const current = q.data?.binding
  useEffect(() => {
    form.resetFields()
    form.setFieldsValue(current ?? { active: true })
    setError('')
  }, [form, current, school])
  const save = async () => {
    setError('')
    setBusy(true)
    try {
      const values = await form.validateFields()
      await sourceAccess.bind(school, values, current?.revision ?? 0)
      notifySuccess('学校消息路由已保存')
      await q.refetch()
    } catch (e) {
      setError((e as Error).message ?? '请核对路由配置')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      {q.error && <Alert type="error" title={q.error.message} />}
      <Space wrap>
        {current && <><Tag>{current.active ? '已启用' : '已暂停，保留原事件'}</Tag>
          <small>路由检查：{formatAdminDateTime(current.checked_at, '尚未校验')}</small></>}
        {readOnly && <Tag>平台维护 · 只读</Tag>}
      </Space>
      {q.data?.backlog && (
        <Typography.Paragraph>
          待绑定 {q.data.backlog.waiting_binding ?? 0} · 待配置{' '}
          {q.data.backlog.waiting_configuration ?? 0} · 暂停 {q.data.backlog.paused ?? 0} · 阻塞{' '}
          {q.data.backlog.blocked ?? 0} · 撤回处理中 {q.data.backlog.withdrawal_jobs ?? 0}
        </Typography.Paragraph>
      )}
      <Form disabled={readOnly} form={form} layout="vertical" initialValues={{ active: true }}>
        <Form.Item
          name="route_id"
          label="消息路由 ID（route_id）"
          rules={[{ required: true, message: '请输入消息路由 ID' }]}
        >
          <Input placeholder="WeKeeper 为本校分配的 route_id" />
        </Form.Item>
        <Form.Item name="active" valuePropName="checked" extra={!readOnly && '暂停后保留原事件。'}>
          <Checkbox>启用消息推送</Checkbox>
        </Form.Item>
        {error && <Alert type="error" title={error} />}
        {!readOnly && <Button
          type="primary"
          loading={busy}
          disabled={q.isLoading || q.isFetching || !!q.error}
          onClick={save}
        >
          保存学校路由
        </Button>}
      </Form>
      {current && <details><summary>路由详情</summary><Descriptions column={1} items={[
        { key: 'id', label: '绑定标识', children: current.id },
        { key: 'revision', label: '生效修订', children: current.revision },
      ]} /></details>}
    </Card>
  )
}
