import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Modal, Space, Table, Tag } from 'antd'
import { registrationBlockApi, registrationBlocksKey } from './api/client'
import type { RegistrationBlock } from './api/contract'
import { formatDate } from '../../../shared/format-date'
import { GovernancePageControls, GovernanceReadError } from './governance-pagination'
import { RegistrationBlockConfirmation } from './registration-block-confirmation'

const originLabel = { account_ban: '账号封禁', platform: '平台指定' }

export function RegistrationBlocks({ page, setPage, onLocate }: { page: number; setPage: (page: number) => void; onLocate: () => void }) {
  const [viewing, setViewing] = useState<RegistrationBlock>()
  const [revoking, setRevoking] = useState<RegistrationBlock>()
  const query = useQuery({ queryKey: [...registrationBlocksKey, page], queryFn: () => registrationBlockApi.registrationBlocks(page) })
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Button type="link" onClick={onLocate}>前往用户管理定位账号</Button>
    <GovernanceReadError error={query.error} retry={() => void query.refetch()} />
    <Table<RegistrationBlock> rowKey="id" dataSource={query.data ?? []} loading={query.isFetching} pagination={false}
      scroll={{ x: 760 }} locale={{ emptyText: query.isError ? '读取失败' : page > 1 ? '没有更多记录' : '暂无禁令记录' }} columns={[
        { title: '禁令编号', dataIndex: 'id', width: 315 },
        { title: '来源', render: (_, block) => originLabel[block.origin] },
        { title: '状态', render: (_, block) => <Tag color={block.status === 'active' ? 'volcano' : 'default'}>{block.status === 'active' ? '禁止注册' : '已解除'}</Tag> },
        { title: '创建时间', render: (_, block) => formatDate(block.created_at) },
        { title: '操作', fixed: 'right', width: 165, render: (_, block) => <Space wrap>
          <Button size="small" onClick={() => setViewing(block)}>查看</Button>
          {block.status === 'active' && <Button size="small" disabled={query.isError || query.isFetching} onClick={() => setRevoking(block)}>解除禁令</Button>}
        </Space> },
      ]} />
    <GovernancePageControls page={page} change={setPage} count={query.data?.length} busy={query.isFetching} error={query.isError} subject="禁令" />
    {viewing && <Modal open title="禁令详情" footer={null} onCancel={() => setViewing(undefined)}>
      <p>禁令编号：{viewing.id}</p><p>来源：{originLabel[viewing.origin]}</p>
      <p>原因：{viewing.reason}</p><p>解除时间：{viewing.revoked_at ? formatDate(viewing.revoked_at) : '—'}</p>
    </Modal>}
    {revoking && <RegistrationBlockConfirmation target={{ kind: 'revoke', block: revoking, origin: originLabel[revoking.origin] }}
      onClose={() => setRevoking(undefined)} refresh={() => query.refetch()} />}
  </Space>
}
