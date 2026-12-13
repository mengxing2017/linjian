import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Input, Select, Space, Table, Tag } from 'antd'
import { formatAdminDateTime } from '../../../shared/format-date'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { browserClient, createSchoolPermissionsClient, type ManagementMember, type School } from './api'
import { roleLabel } from './member-permission-draft'
import { MemberPermissionEditor } from './member-permission-editor'

const permissionsApi = createSchoolPermissionsClient(browserClient)
interface Props { school: School; platformAdmin: boolean; currentUserId?: string; refresh: () => Promise<void> }

export function Members(props: Props) {
  return <MemberWorkspace key={JSON.stringify([props.school.id, props.currentUserId, props.platformAdmin])} {...props} />
}

function MemberWorkspace({ school, platformAdmin, currentUserId, refresh }: Props) {
  const cache = useQueryClient()
  const capture = useOperationScope(`${currentUserId}:${school.id}`)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [roleFilter, setRoleFilter] = useState<string>()
  const [onlyOverrides, setOnlyOverrides] = useState(false)
  const [candidates, setCandidates] = useState(false)
  const [target, setTarget] = useState<ManagementMember>()
  const [refreshFailed, setRefreshFailed] = useState(false)
  const restoreFocus = useRef<string>(undefined)
  const list = useRef<HTMLDivElement>(null)
  const scope = ['linjian', 'school-members', currentUserId, school.id]
  const records = useQuery({ queryKey: [...scope, candidates, page, search, roleFilter, onlyOverrides], queryFn: ({ signal }) => (candidates ? permissionsApi.candidates : permissionsApi.members)(school.id, { page, search, role: roleFilter, has_overrides: onlyOverrides ? true : undefined }, signal) })

  useEffect(() => {
    if (target || !restoreFocus.current || !list.current) return
    const buttons = [...list.current.querySelectorAll<HTMLButtonElement>('[data-permission-target]')]
    const trigger = buttons.find(button => button.dataset.permissionTarget === restoreFocus.current)
    ;(trigger ?? list.current).focus()
    restoreFocus.current = undefined
  }, [target])

  function close() { restoreFocus.current = target?.id; setTarget(undefined) }

  async function refreshList() {
    const active = capture()
    const ok = await refreshAfterWrite(() => Promise.all([
      cache.invalidateQueries({ queryKey: ['linjian'] }, { throwOnError: true }),
      cache.invalidateQueries({ queryKey: ['business'] }, { throwOnError: true }),
      refresh(),
    ]), () => { if (active()) setRefreshFailed(true) })
    if (ok && active()) setRefreshFailed(false)
  }

  if (target) return <MemberPermissionEditor key={target.id} school={school} account={target} currentUserId={currentUserId} platformAdmin={platformAdmin} onBack={close} onSaved={() => {
    notifySuccess('成员授权已更新')
    close()
    void refreshList()
  }} />

  return <div ref={list} tabIndex={-1} aria-label="学校后台成员列表">
    <Space orientation="vertical" style={{ width: '100%' }}>
      {records.error && <Alert type="error" title={records.error.message} />}
      {refreshFailed && <Alert type="warning" title="成员授权已更新，列表刷新失败，请刷新查看" action={<Button onClick={() => void refreshList()}>重试刷新</Button>} />}
      <Space wrap>
        <Input.Search aria-label="搜索后台成员" value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} placeholder="姓名或账号" />
        <Select aria-label="角色筛选" allowClear placeholder="有效后台成员" value={roleFilter} onChange={value => { setRoleFilter(value); setPage(1) }} options={['admin', 'operator', 'member', 'revoked'].map(value => ({ value, label: roleLabel(value) }))} style={{ width: 180 }} />
        <Checkbox checked={onlyOverrides} onChange={event => { setOnlyOverrides(event.target.checked); setPage(1) }}>仅有单独配置</Checkbox>
        {platformAdmin && <Button onClick={() => { setCandidates(value => !value); setPage(1) }}>{candidates ? '返回已授权成员' : '添加后台成员'}</Button>}
      </Space>
      <Table<ManagementMember> className="linjian-data-table" tableLayout="fixed" scroll={{ x: 1000 }} rowKey="id" loading={records.isPending} dataSource={records.data?.items ?? []} pagination={false} columns={[
        { title: '姓名 / 账号', render: (_, record) => `${record.display_name} / ${record.username}` },
        { title: '角色', render: (_, record) => <Tag>{record.platform_admin ? '平台管理员（学校覆盖不可限制）' : roleLabel(record.role)}</Tag> },
        { title: '状态', render: (_, record) => record.active ? '启用' : '停用' },
        { title: '单独配置', dataIndex: 'override_count' },
        { title: '最近变更', render: (_, record) => formatAdminDateTime(record.updated_at) },
        { title: '操作', fixed: 'right', width: 180, render: (_, record) => <Button data-permission-target={record.id} onClick={() => setTarget(record)}>查看 / 配置权限</Button> },
      ]} />
      <Space><Button disabled={page <= 1} onClick={() => setPage(value => value - 1)}>上一页</Button><span>第 {page} 页</span><Button disabled={!records.data?.page?.has_more} onClick={() => setPage(value => value + 1)}>下一页</Button></Space>
    </Space>
  </div>
}
