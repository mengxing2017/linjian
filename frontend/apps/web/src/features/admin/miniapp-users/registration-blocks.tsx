import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Input, Space, Table, Tag } from 'antd'
import { registrationBlockApi } from './api/client'
import type { RegistrationBlock } from './api/contract'
import { notifySuccess } from '../../../shared/notify'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'

export function RegistrationBlocks({ accountId }: { accountId?: string }) {
  const queryClient = useQueryClient()
  const [opened, setOpened] = useState(false)
  const [page, setPage] = useState(1)
  const [reason, setReason] = useState(''), [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState(''), [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const capture = useOperationScope(`${accountId}:${opened}`)
  useEffect(() => { setReason(''); setPassword(''); setConfirmation(''); setError('') }, [accountId, opened])
  const query = useQuery({ queryKey: ['linjian', 'registration-blocks', page], queryFn: () => registrationBlockApi.registrationBlocks(page), enabled: opened })
  const reviews = useQuery({ queryKey: ['linjian', 'cancellation-reviews', page], queryFn: () => registrationBlockApi.cancellationReviews(page), enabled: opened })
  async function run(block?: RegistrationBlock) {
    if (locked.current || (!block && !accountId) || !reason.trim() || !password || confirmation.trim() !== (block ? '确认解除禁令' : '确认禁止注册')) return
    const active = capture()
    locked.current = true
    setBusy(true); setError('')
    try {
      if (block) await registrationBlockApi.revokeRegistrationBlock(block.id, block.revision, reason.trim(), password)
      else if (accountId) await registrationBlockApi.createRegistrationBlock(accountId, reason.trim(), password)
      if (!active()) return
      notifySuccess(block ? '微信身份注册禁令已解除' : '微信身份注册禁令已创建')
      setReason(''); setPassword(''); setConfirmation('')
      await refreshAfterWrite(() => Promise.all([
        query.refetch(),
        queryClient.invalidateQueries({ queryKey: ['linjian', 'miniapp-users'] }),
        queryClient.invalidateQueries({ queryKey: ['linjian', 'miniapp-user'] }),
      ]), () => { if (active()) setError('禁令操作已完成，列表刷新失败，请刷新查看') })
    } catch (failure) { if (active()) setError(failure instanceof Error ? failure.message : '操作失败') }
    finally { locked.current = false; setBusy(false); if (active()) setPassword('') }
  }
  return <Card size="small" title="微信身份注册禁令（平台）" extra={<Button onClick={() => setOpened(!opened)}>{opened ? '收起' : '管理禁令'}</Button>}>
    <p>账号封禁自动禁止同一微信身份重新注册；注销不会解除禁令。解封原账号与解除注册禁令是两个独立操作。</p>
    {opened && <Space orientation="vertical" style={{ width: '100%' }}>
      {(error || query.error) && <Alert type="error" title={error || query.error?.message} />}
      {error.includes('刷新失败') && <Button onClick={() => {
        const active = capture()
        void refreshAfterWrite(() => query.refetch(), () => { if (active()) setError('禁令操作已完成，列表刷新失败，请刷新查看') }).then(ok => { if (ok && active()) setError('') })
      }}>重试刷新</Button>}
      <Input.TextArea aria-label="禁令操作原因" placeholder="必填：处置原因与证据编号，或解除理由" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
      <Input.Password aria-label="当前管理员密码" placeholder="操作前验证当前管理员密码" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
      <Input aria-label="禁令最终确认" placeholder="新增输入：确认禁止注册；解除输入：确认解除禁令" value={confirmation} onChange={event => setConfirmation(event.target.value)} />
      {accountId && <p>本次处置账号编号：{accountId}。请与已打开的用户详情核对后再确认。</p>}
      <Button danger disabled={!accountId || !reason.trim() || !password || confirmation.trim() !== '确认禁止注册' || busy} loading={busy} onClick={() => void run()}>禁止当前选中用户的微信身份重新注册</Button>
      {!accountId && <p>请先从用户列表打开目标详情，再执行指定微信身份处置。不按昵称或手工 OpenID 猜测身份。</p>}
      <Table<RegistrationBlock> rowKey="id" dataSource={query.data ?? []} loading={query.isFetching} pagination={false} columns={[
        { title: '处置编号', dataIndex: 'id' }, { title: '来源', render: (_, block) => ({ account_ban: '账号封禁', platform: '平台指定', backfill: '历史补齐' })[block.origin] }, { title: '原因', dataIndex: 'reason' },
        { title: '状态', render: (_, block) => <Tag>{block.status === 'active' ? '禁止注册' : '已解除'}</Tag> },
        { title: '操作', fixed: 'right', width: 130, render: (_, block) => block.status === 'active' && <Button disabled={busy || !reason.trim() || !password || confirmation.trim() !== '确认解除禁令'} onClick={() => void run(block)}>解除此条禁令</Button> },
      ]} />
      <Space><Button disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>上一页</Button><span>第 {page} 页</span><Button disabled={(query.data?.length ?? 0) < 30 || busy} onClick={() => setPage(page + 1)}>下一页</Button></Space>
      <h3>注销清理与隐私复核</h3>
      <p>复核中的历史正文、附件、审计及来源副本保持隔离。此处不提供恢复账号或未完成清理就标记完成的操作。</p>
      {reviews.error && <Alert type="error" title={reviews.error.message} />}
      <Table rowKey="id" dataSource={reviews.data ?? []} pagination={false} loading={reviews.isFetching} columns={[
        { title: '注销编号', dataIndex: 'id' }, { title: '状态', dataIndex: 'phase' },
        { title: '帖子', dataIndex: 'post_count' }, { title: '评论', dataIndex: 'comment_count' },
        { title: '重试次数', dataIndex: 'attempts' }, { title: '最近错误', dataIndex: 'last_error_code' },
        { title: '待核对来源事件', render: (_, review) => review.source_events.join('、') || '无' },
      ]} />
    </Space>}
  </Card>
}
