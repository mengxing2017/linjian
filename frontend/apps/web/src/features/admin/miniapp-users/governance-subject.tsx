import { Space, Typography } from 'antd'
import type { GovernanceSubject } from './api/contract'

export function resolvedSubject(subject?: GovernanceSubject): subject is GovernanceSubject & { account_id: string; lifecycle: 'active' | 'closing' | 'cancelled' } {
  return Boolean(subject?.account_id && (subject.lifecycle === 'active' || subject.lifecycle === 'closing' || subject.lifecycle === 'cancelled'))
}

export function GovernanceSubjectView({ subject, detail }: { subject?: GovernanceSubject; detail?: boolean }) {
  if (!resolvedSubject(subject)) return <Typography.Text type="secondary">无法核对原账号</Typography.Text>
  const active = subject.lifecycle === 'active'
  return <Space orientation="vertical" size={2}>
    <Typography.Text strong>{active ? subject.nickname || '在用小程序账号' : subject.lifecycle === 'closing' ? '原账号注销中' : '原账号已注销'}</Typography.Text>
    <Typography.Text copyable={detail ? { text: subject.account_id } : false} style={{ overflowWrap: 'anywhere' }}>论坛用户 ID：{subject.account_id}</Typography.Text>
    {active && <Typography.Text type="secondary">{subject.school_name || '未绑定学校'}{detail && subject.account_status ? ` · ${subject.account_status === 'banned' ? '原账号已封禁' : '原账号正常'}` : ''}</Typography.Text>}
  </Space>
}
