import { navigationPagination } from '../../../shared/navigation'
import { ListPanel } from '../../../shared/list-panel'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Drawer, Input, Modal, Select, Space, Table, Tag } from 'antd'
import { ApiError, identity, workspace, type ManagedAccount, type Row, type School, type User } from './api'
import { Editor } from './editor'
import { schoolRoleLabel } from '../../../app/shell'
import { actionColumn, RowActions } from '../../../shared/row-actions'
import { notifySuccess } from '../../../shared/notify'

const statusOptions = [
  { value: '', label: '全部状态' },
  { value: 'true', label: '启用' },
  { value: 'false', label: '停用' },
]
const value = (row: Row, key: string) => String(row[key] ?? '')

function deleteBlock(account: ManagedAccount, currentId: string) {
  if (account.id === currentId || account.delete_disabled_reason === 'cannot_delete_self') {
    return '不能删除自己的管理员账号'
  }
  if (account.delete_disabled_reason === 'last_platform_admin') return '平台至少需要保留一位有效管理员'
  if (account.can_delete !== true) return '当前账号不可删除'
  return ''
}

export {Schools} from './school-profile'

function AccountSchools({ account, schools }: { account: Row; schools: School[] }) {
  const q = useQuery({
    queryKey: ['business', 'account-grants', account.id, schools.map((s) => s.id)],
    queryFn: async ({ signal }) =>
      (
        await Promise.all(
          schools.map(async (school) => {
            const members = await workspace.list(school.id, 'members', '', signal)
            const member = members.items.find((m) => m.id === account.id)
            return member ? { school, role: value(member, 'role') } : undefined
          }),
        )
      ).filter((item) => item !== undefined),
  })
  return (
    <section>
      <h3>学校授权</h3>
      <p>一个账号可以在多所学校拥有不同角色。撤销单校授权请进入对应学校的成员管理。</p>
      {q.isPending && <p role="status">正在加载学校授权…</p>}
      {q.error && (
        <Alert
          type="error"
          title={q.error.message}
          action={<Button onClick={() => void q.refetch()}>重试</Button>}
        />
      )}
      {q.data?.length === 0 && <p>暂无学校授权</p>}
      {q.data?.map(({ school, role }) => (
        <p key={school.id}>
          {school.name} · {schoolRoleLabel(role)}
          {school.status !== 'normal' && ' · 学校已隐藏'}
        </p>
      ))}
      <p>
        绑定学校：
        {schools.find((s) => s.id === account.bound_school_id)?.name ??
          (account.bound_school_id ? '学校不可用' : '未绑定')}
        （与学校授权分别维护）
      </p>
    </section>
  )
}

export function Accounts({
  administrators,
  user,
  schools,
}: {
  administrators: boolean
  user: User
  schools: School[]
}) {
  const cache = useQueryClient()
  const q = useQuery({ queryKey: ['accounts'], queryFn: identity.accounts })
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false),
    [selected, setSelected] = useState<string>(),
    [action, setAction] = useState<'details' | 'edit' | 'password'>('details')
  const [deleteTarget, setDeleteTarget] = useState<ManagedAccount>()
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const deletePending = useRef(false)
  const refresh = () => cache.invalidateQueries({ queryKey: ['accounts'] })
  const records = q.data?.filter((a) => Boolean(a.platform_admin) === administrators) ?? []
  const rows = records.filter(
    (a) =>
      `${value(a, 'username')} ${value(a, 'display_name')}`
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()) &&
      (!status || String(a.active) === status),
  )
  const account = records.find((a) => a.id === selected)
  const accountLabel = administrators ? '平台管理员' : '后台账号'
  const createAccount = administrators ? identity.createPlatformAdmin : identity.create
  const confirmDelete = async () => {
    if (!deleteTarget || deletePending.current) return
    deletePending.current = true
    setDeleting(true)
    setDeleteError('')
    try {
      await identity.deletePlatformAdmin(deleteTarget.id)
      notifySuccess('平台管理员已删除')
      await refresh()
      setDeleteTarget(undefined)
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : '删除失败，请重试')
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        await refresh()
        setDeleteTarget(undefined)
      }
    } finally {
      deletePending.current = false
      setDeleting(false)
    }
  }
  const open = (a: Row, next: typeof action) => {
    setSelected(a.id)
    setAction(next)
    setCreating(false)
  }
  return (
    <ListPanel
      title={administrators ? '平台管理员列表' : '后台账号列表'}
      actions={
        <Button
          type="primary"
          onClick={() => {
            setCreating(true)
            setSelected(undefined)
          }}
        >
          {administrators ? '新增平台管理员' : '新建'}
        </Button>
      }
      filters={
        <>
          <Space wrap>
            <Input
              aria-label="搜索账号或昵称"
              placeholder="搜索账号或昵称"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
            <Select
              aria-label="状态筛选"
              style={{ width: 120 }}
              value={status}
              options={statusOptions}
              onChange={(v) => {
                setStatus(v)
                setPage(1)
              }}
            />

          </Space>
        </>
      }
    >
      {deleteError && !deleteTarget && <Alert type="error" title={deleteError} />}
      {q.error && (
        <Alert
          type="error"
          title={q.error.message}
          action={<Button onClick={() => void q.refetch()}>重试</Button>}
        />
      )}

      <Table<ManagedAccount>

        className="linjian-data-table"

        tableLayout="fixed"
        rowKey="id"
        loading={q.isPending}
        dataSource={rows}
        scroll={{ x: 800 }}
        pagination={{ ...navigationPagination,
          current: Math.min(page, Math.max(1, Math.ceil(rows.length / 10))),
          pageSize: 10,
          onChange: setPage,
          showSizeChanger: false,
          showTotal: (total) => `共 ${total} 个账号`,
        }}
        columns={[
          { title: '账号', width: 160, render: (_, a) => value(a, 'username') },
          { title: '昵称', width: 160, render: (_, a) => value(a, 'display_name') },
          { title: '身份', width: 140, render: (_, a) => (a.platform_admin ? '平台管理员' : '普通账号') },
          {
            title: '状态',
            width: 100,
            render: (_, a) => (
              <Tag color={a.active ? 'success' : 'default'}>{a.active ? '启用' : '停用'}</Tag>
            ),
          },
          actionColumn<ManagedAccount>({
            width: 240,
            render: (a) => {
              const reason = administrators ? deleteBlock(a, user.id) : ''
              return (
              <Space orientation="vertical" size={0}>
                <Space size={4}>
                  <RowActions
                    label={value(a, 'display_name') || value(a, 'username')}
                    primaryCount={1}
                    actions={[
                      { key: 'details', label: '详情', onClick: () => open(a, 'details') },
                      ...(!administrators && a.id !== user.id
                        ? [{ key: 'edit', label: '编辑', onClick: () => open(a, 'edit') }]
                        : []),
                      { key: 'password', label: '重置密码', onClick: () => open(a, 'password') },
                    ]}
                  />
                  {administrators && (
                    <Button
                      type="link"
                      danger
                      aria-label={`删除 ${value(a, 'username')}`}
                      disabled={Boolean(reason) || q.isFetching || deleting}
                      onClick={() => { setDeleteError(''); setDeleteTarget(a) }}
                    >
                      删除
                    </Button>
                  )}
                </Space>
                {reason && <Tag>{reason}</Tag>}
              </Space>
              )
            },
          }),
        ]}
      />
      {creating && (
        <Drawer
          open
          size="large"
          title={`新建${accountLabel}`}
          onClose={() => setCreating(false)}
          destroyOnHidden
        >
          <Editor
            columns
            fields={[
              { name: 'username', title: '账号' },
              { name: 'display_name', title: '昵称' },
              { name: 'password', title: '初始密码（至少12个字符）', type: 'password', wide: true },
            ]}
            submit={`创建${accountLabel}`}
            success={`${accountLabel}已创建`}
            onSave={async (v) => {
              await createAccount({
                username: v.username,
                display_name: v.display_name,
                password: v.password,
              })
            }}
            onSaved={async () => { await refresh(); setCreating(false) }}
          />
        </Drawer>
      )}
      <Modal
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `删除平台管理员「${value(deleteTarget, 'username')}」？` : '删除平台管理员'}
        okText="确认删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={deleting}
        cancelButtonProps={{ disabled: deleting }}
        closable={!deleting}
        keyboard={!deleting}
        mask={{ closable: false }}
        onCancel={() => { if (!deletePending.current) { setDeleteTarget(undefined); setDeleteError('') } }}
        onOk={() => void confirmDelete()}
      >
        <p>删除后该账号将无法登录，历史操作记录会保留。</p>
        {deleteError && <Alert type="error" title={deleteError} />}
      </Modal>
      {account && (
        <Drawer
          open
          size="large"
          title={`${value(account, 'display_name')} · ${value(account, 'username')}`}
          onClose={() => setSelected(undefined)}
        >
          <Descriptions
            title="基本信息"
            bordered
            column={1}
            items={[
              { key: 'id', label: '账号 ID', children: account.id },
              { key: 'username', label: '账号', children: value(account, 'username') },
              { key: 'name', label: '昵称', children: value(account, 'display_name') },
              {
                key: 'status',
                label: '账号状态',
                children: (
                  <Tag color={account.active ? 'success' : 'default'}>
                    {account.active ? '启用' : '停用'}
                  </Tag>
                ),
              },
            ]}
          />
          <div className="detail-section" />
          {action === 'details' &&
            (administrators ? (
              <p>权限范围：全平台、所有学校，无需逐校授权。</p>
            ) : (
              <AccountSchools account={account} schools={schools} />
            ))}
          {action === 'edit' && !administrators && (
            <Editor
              key={`${account.id}:edit`}
              success="账号资料已更新"
              fields={[
                { name: 'display_name', title: '昵称', value: value(account, 'display_name') },
                {
                  name: 'active',
                  title: '账号状态（全平台）',
                  value: String(account.active),
                  options: statusOptions.slice(1),
                },
              ]}
              onSave={async (v) => {
                await identity.update(account.id, {
                  display_name: v.display_name,
                  active: v.active === 'true',
                })
              }}
              onSaved={refresh}
            />
          )}
          {action === 'password' && (
            <>
              <p>
                重置后将退出该账号的所有登录会话。
                {account.id === user.id && '这是当前登录账号，保存后需要重新登录。'}
              </p>
              <Editor
                key={`${account.id}:password`}
                fields={[{ name: 'password', title: '新密码（至少12个字符）', type: 'password' }]}
                submit="确认重置密码"
                success={account.id === user.id ? '密码已重置，请重新登录' : '密码已重置'}
                onSave={async (v) => {
                  await identity.reset(account.id, v.password)
                }}
                onSaved={async () => {
                  if (account.id === user.id) {
                    await cache.cancelQueries()
                    cache.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' })
                    cache.setQueryData(['session'], null)
                  }
                }}
              />
            </>
          )}
        </Drawer>
      )}
    </ListPanel>
  )
}
