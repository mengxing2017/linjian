import { formatAdminDateTime } from '../../../shared/format-date'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Descriptions, Space, Tag, Typography } from 'antd'
import { sourceAccess } from './api'

export function SourceConnections() {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const q = useQuery({
    queryKey: ['linjian', 'source-connections'],
    queryFn: sourceAccess.connections,
  })
  const verify = async () => {
    setError('')
    setBusy(true)
    try {
      await sourceAccess.verify()
      await q.refetch()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card loading={q.isPending}>
      {q.error && <Alert type="error" title={q.error.message} />}
      {q.data?.configured ? (
        <>
          <Space wrap>
            <Tag color={q.data.connection ? 'success' : 'default'}>{q.data.connection ? '已验证' : '已配置 · 尚未验证'}</Tag>
            {q.data.connection && <span>最近验证时间：{formatAdminDateTime(q.data.connection.checked_at)}</span>}
            <Button type="primary" loading={busy} onClick={verify}>验证连接</Button>
          </Space>
          <Descriptions
            column={1}
            items={[
              { key: 'origin', label: 'WeKeeper 地址', children: q.data.origin },
              {
                key: 'key',
                label: '调用方凭据 ID（key_id）',
                children: <Typography.Text copyable>{q.data.key_id}</Typography.Text>,
              },
              { key: 'secret', label: '签名密钥（secret）', children: '已配置' },
            ]}
          />
          {error && <Alert type="error" title={error} />}
        </>
      ) : (
        q.data && (
          <Alert
            type="warning"
            title="尚未配置 WeKeeper 连接，请由部署人员填写服务地址、key_id 和 secret。"
          />
        )
      )}
    </Card>
  )
}
