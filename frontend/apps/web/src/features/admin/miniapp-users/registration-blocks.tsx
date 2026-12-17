import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Space, Table, Tag } from 'antd'
import { registrationBlockApi, registrationBlocksKey } from './api/client'
import type { RegistrationBlock } from './api/contract'
import { formatAdminDateTime } from '../../../shared/format-date'
import { GovernancePageControls, GovernanceReadError } from './governance-pagination'
import { RegistrationBlockConfirmation } from './registration-block-confirmation'
import { accountLookup, GovernanceSearchForm, type GovernanceSearch } from './governance-search'
import { GovernanceSubjectView, resolvedSubject } from './governance-subject'

const originLabel = { account_ban: '账号封禁', timed_account_ban: '限时账号封禁', platform: '平台指定' }
const statusLabel = { active: '禁止注册', expired: '已到期', revoked: '已解除' }

type Search = GovernanceSearch<RegistrationBlock['status']>

export function RegistrationBlocks({ search, onSearch, onLocate, onReviews }: {
  search: Search; onSearch: (next: Search) => void; onLocate: (id?: string) => void; onReviews: (id: string) => void
}) {
  const [viewing, setViewing] = useState<RegistrationBlock>()
  const [revoking, setRevoking] = useState<RegistrationBlock>()
  const { page, mode, value, status } = search
  const filters = { ...(mode === 'nickname' && value ? { nickname: value } : accountLookup(search)), ...(status ? { status } : {}) }
  const query = useQuery({ queryKey: [...registrationBlocksKey, page, filters], queryFn: ({ signal }) => registrationBlockApi.registrationBlocks(page, filters, signal), gcTime: 0 })
  const subject = viewing?.subject
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <GovernanceSearchForm search={search} onSearch={onSearch} statusLabel="全部禁令状态"
      modes={[{ value: 'account_id', label: '论坛用户 ID' }, { value: 'record_id', label: '禁令编号' }, { value: 'nickname', label: '在用论坛昵称' }]}
      statuses={[{ value: 'active', label: '禁止注册' }, { value: 'expired', label: '已到期' }, { value: 'revoked', label: '已解除' }]} />
    <Button type="link" onClick={() => onLocate()}>前往用户管理定位账号</Button>
    <GovernanceReadError error={query.error} retry={() => void query.refetch()} />
    <Table<RegistrationBlock> rowKey="id" dataSource={query.data ?? []} loading={query.isFetching} pagination={false}
      scroll={{ x: 1050 }} locale={{ emptyText: query.isError ? '读取失败' : page > 1 ? '没有更多记录' : value || status ? '没有匹配记录，请核对编号类型和完整编号' : '暂无禁令记录' }} columns={[
        { title: '关联小程序账号', width: 285, render: (_, block) => <GovernanceSubjectView subject={block.subject} /> },
        { title: '状态', render: (_, block) => <Tag color={block.status === 'active' ? 'volcano' : 'default'}>{statusLabel[block.status]}</Tag> },
        { title: '到期（北京时间）', render: (_, block) => formatAdminDateTime(block.expires_at) },
        { title: '来源', render: (_, block) => originLabel[block.origin] },
        { title: '禁令编号', dataIndex: 'id', width: 285 },
        { title: '创建时间', render: (_, block) => formatAdminDateTime(block.created_at) },
        { title: '操作', fixed: 'right', width: 115, render: (_, block) => <Button size="small" onClick={() => setViewing(block)}>查看并核对</Button> },
      ]} />
    <GovernancePageControls page={page} change={next => onSearch({ ...search, page: next })} count={query.data?.length} busy={query.isFetching} error={query.isError} subject="禁令" />
    {viewing && !revoking && <Drawer open title="禁令核对" onClose={() => setViewing(undefined)} footer={resolvedSubject(subject) && viewing.status === 'active' && viewing.origin !== 'timed_account_ban' && <div className="drawer-actions"><Button danger disabled={query.isError || query.isFetching} onClick={() => setRevoking(viewing)}>解除禁令</Button></div>}>
      <GovernanceSubjectView subject={subject} detail />
      <p>禁令编号：{viewing.id}</p><p>来源：{originLabel[viewing.origin]}</p>
      <p>状态：{statusLabel[viewing.status]}</p>
      {viewing.expires_at && <p>到期时间（北京时间）：{formatAdminDateTime(viewing.expires_at)}</p>}
      <p>原因：{viewing.reason}</p><p>创建时间：{formatAdminDateTime(viewing.created_at)}</p>
      <p>解除时间：{viewing.revoked_at ? formatAdminDateTime(viewing.revoked_at) : '—'}</p>
      {resolvedSubject(subject) ? <Space wrap>
        {subject.lifecycle === 'active' && <Button onClick={() => onLocate(subject.account_id)}>查看原账号</Button>}
        <Button onClick={() => onReviews(subject.account_id)}>查询同原账号的注销复核</Button>
      </Space> : <Alert type="warning" title="无法核对原账号，不允许解除。请按禁令编号走平台人工调查。" />}
    </Drawer>}
    {revoking && <RegistrationBlockConfirmation target={{ kind: 'revoke', block: revoking, origin: originLabel[revoking.origin] }}
      onClose={() => { setRevoking(undefined); setViewing(undefined) }} refresh={() => query.refetch()} />}
  </Space>
}
