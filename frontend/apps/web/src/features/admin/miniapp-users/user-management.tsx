import dayjs from 'dayjs'
import { RegistrationBlockConfirmation } from './registration-block-confirmation'
import { registrationBlocksKey } from './api/client'
import { DatePicker } from '../../../shared/date-picker'
import { UserAvatar } from './user-avatar'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Drawer, Empty, Input, Modal, Select, Space, Table, Tag } from 'antd'
import { miniappUsers, type MiniappUser, type UserFilters } from './api'
import { formatAdminDateTime } from '../../../shared/format-date'
import { PaginationControls } from '../../../shared/pagination-controls'
import { actionColumn, RowActions } from '../../../shared/row-actions'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { directMessagesApi } from '../direct-messages/api'

type UserAction = 'ban' | 'unban' | 'mobile' | 'school'
const titles = { ban: '封禁账号', unban: '解除封禁', mobile: '纠正手机号', school: '纠正所属学校' }

export function MiniappUsers({
  school,
  platformAdmin,
  schoolAdmin,
  schools,
  onViewSchoolChanges,
  operatorId,
  onOfficialContact,
  initialAccount,
  onCloseInitialAccount,
}: {
  school?: string
  platformAdmin: boolean
  schoolAdmin: boolean
  schools: Array<{ id: string; name: string }>
  onViewSchoolChanges?: (accountId: string) => void
  operatorId?: string
  onOfficialContact?: (accountId: string) => void
  initialAccount?: string
  onCloseInitialAccount?: () => void
}) {
  const cache = useQueryClient()
  const locked = useRef(false)
  const [filters, setFilters] = useState<UserFilters>({}),
    [global, setGlobal] = useState(platformAdmin && !!initialAccount),
    [moreFilters, setMoreFilters] = useState(false),
    [selected, setSelected] = useState(platformAdmin ? initialAccount : undefined),
    [error, setError] = useState('')
  const [operation, setOperation] = useState<{ action: UserAction; target: MiniappUser }>(),
    [creatingBlock, setCreatingBlock] = useState<MiniappUser>(),
    [reload, setReload] = useState<'verify' | 'committed'>(),
    [reason, setReason] = useState(''),
    [value, setValue] = useState(''),
    [busy, setBusy] = useState(false)
  const scope = platformAdmin && global ? undefined : school
  const capture = useOperationScope(JSON.stringify([school, scope, global, selected, platformAdmin, schoolAdmin]))
  const officialAgent = useQuery({ queryKey: ['linjian', 'official-agent', operatorId], queryFn: () => directMessagesApi.agent(operatorId!), enabled: platformAdmin && !!operatorId, staleTime: 0, retry: false })
  const enabled = !!scope || (platformAdmin && global)
  const q = useQuery({
    queryKey: ['linjian', 'miniapp-users', scope, filters],
    queryFn: ({ signal }) => miniappUsers.list(scope, filters, signal),
    enabled,
  })
  const detail = useQuery({
    queryKey: ['linjian', 'miniapp-user', scope, selected],
    queryFn: ({ signal }) => miniappUsers.detail(scope, selected!, signal),
    enabled: enabled && !!selected,
  })
  function closeAction() {
    setOperation(undefined)
    setError('')
    setReload(undefined)
    setReason('')
    setValue('')
  }
  function closeDetail() {
    setSelected(undefined)
    setCreatingBlock(undefined)
    closeAction()
  }
  const change = (v: Partial<UserFilters>) => {
    closeDetail()
    setFilters((old) => ({ ...old, ...v, page: 1 }))
  }
  const refresh = () => Promise.all([q.refetch(), detail.refetch()])
  async function refreshAction(active: () => boolean, committed: boolean) {
    const ok = await refreshAfterWrite(refresh, () => {
      if (active()) setError(committed ? '账号操作已完成，刷新失败，请重试刷新。' : '重新加载失败，请重试刷新。')
    })
    if (ok && active()) closeAction()
  }
  function startAction(action: UserAction, target: MiniappUser, initialValue = '') {
    closeAction()
    setOperation({ action, target })
    setValue(initialValue)
  }
  async function save() {
    if (!operation || locked.current || (!reload && !reason.trim())) return
    const { action, target } = operation
    if (target.id !== selected) return
    const active = capture()
    locked.current = true
    setBusy(true)
    setError('')
    try {
      if (reload) {
        await refreshAction(active, reload === 'committed')
        return
      }
      try {
        if (action === 'ban' || action === 'unban') await miniappUsers.status(scope, target, action === 'ban' ? 'banned' : 'normal', reason.trim())
        else if (action === 'mobile') await miniappUsers.correctMobile(target, value, reason.trim())
        else await miniappUsers.correctSchool(target, value, reason.trim())
      } catch (failure) {
        if (!active()) return
        const status = (failure as { status?: number } | null)?.status
        if (status === 409 || !status || status >= 500) {
          setReload('verify')
          setError(status === 409 ? '账号记录已变更。请重新加载并核对后再操作。' : '未能确认操作结果。请重新加载并核对，勿重复提交。')
        } else setError(failure instanceof Error ? failure.message : '操作失败')
        return
      }
      void cache.invalidateQueries({ queryKey: ['linjian', 'miniapp-users'], refetchType: 'none' })
      void cache.invalidateQueries({ queryKey: ['linjian', 'miniapp-user'], refetchType: 'none' })
      if (action === 'ban') void cache.invalidateQueries({ queryKey: registrationBlocksKey, refetchType: 'none' })
      if (!active()) return
      notifySuccess({ ban: '账号已封禁', unban: '账号封禁已解除', mobile: '手机号已纠正', school: '所属学校已纠正' }[action])
      setReload('committed')
      await refreshAction(active, true)
    } finally {
      locked.current = false
      if (active()) setBusy(false)
    }
  }
  const user = detail.data
  const action = operation?.action
  const advancedCount = [filters.account_kind === 'simulated', filters.created_from, filters.created_to].filter(Boolean).length
  return (
    <Space orientation="vertical" style={{ width: '100%' }}>
      {q.error && <Alert type="error" title={q.error.message} />}
      <Space wrap>
        {platformAdmin && (
          <Select
            aria-label="用户范围"
            style={{ width: 200 }}
            popupMatchSelectWidth={false}
            value={global ? 'global' : 'school'}
            options={[
              { value: 'school', label: '当前学校' },
              { value: 'global', label: '全部学校（含未绑定）' },
            ]}
            onChange={(v) => {
              setGlobal(v === 'global')
              change({ school_id: undefined, unbound: undefined })
            }}
          />
        )}
        {platformAdmin && global && (
          <Select
            aria-label="所属学校"
            allowClear
            showSearch
            optionFilterProp="label"
            popupMatchSelectWidth={false}
            placeholder="全部学校"
            style={{ width: 220 }}
            value={filters.unbound ? 'unbound' : filters.school_id}
            options={[
              { value: 'unbound', label: '未绑定学校' },
              ...schools.map((s) => ({ value: s.id, label: s.name })),
            ]}
            onChange={(v) =>
              change({
                unbound: v === 'unbound' ? true : undefined,
                school_id: v && v !== 'unbound' ? v : undefined,
              })
            }
          />
        )}
        <Input
          aria-label="搜索昵称"
          placeholder="昵称"
          value={filters.search ?? ''}
          onChange={(e) => change({ search: e.target.value })}
        />
        <Input
          aria-label="搜索手机号"
          placeholder="手机号"
          value={filters.mobile ?? ''}
          maxLength={11}
          onChange={(e) => change({ mobile: e.target.value })}
        />
        <Select
          aria-label="状态"
          allowClear
          placeholder="全部状态"
          style={{ width: 130 }}
          value={filters.status}
          options={[
            { value: 'normal', label: '正常' },
            { value: 'banned', label: '封禁' },
          ]}
          onChange={(status) => change({ status })}
        />
        <Button aria-expanded={moreFilters} aria-controls="miniapp-user-filters" onClick={() => setMoreFilters(!moreFilters)}>更多筛选{advancedCount ? `（${advancedCount}）` : ''}</Button>
        <Button onClick={() => { closeDetail(); setFilters({}) }}>重置</Button>
        <Button onClick={() => void q.refetch()} disabled={!enabled}>
          刷新用户
        </Button>
      </Space>
      <div id="miniapp-user-filters" hidden={!moreFilters}>
        <Space wrap>
          <Select aria-label="账号类型" value={filters.account_kind ?? 'ordinary'} onChange={(account_kind) => change({ account_kind })} options={[{ value: 'ordinary', label: '普通账号' }, { value: 'simulated', label: '模拟作者' }]} />
          <DatePicker
          aria-label="注册开始日期"
          format="YYYY-MM-DD"
          value={filters.created_from ? dayjs(filters.created_from.slice(0, 10)) : null}
          onChange={date => change({
            created_from: date ? date.format('YYYY-MM-DD') + 'T00:00:00+08:00' : undefined,
          })}
        />
        <DatePicker
          aria-label="注册结束日期"
          format="YYYY-MM-DD"
          value={filters.created_to ? dayjs(filters.created_to.slice(0, 10)) : null}
          onChange={date => change({
            created_to: date ? date.format('YYYY-MM-DD') + 'T23:59:59.999+08:00' : undefined,
          })}
        />
        </Space>
      </div>
      {!enabled ? (
        <Empty description={platformAdmin ? '请先选择学校，或切换到全部学校范围。' : '请先选择学校。'} />
      ) : (
        <Table<MiniappUser>
          className="linjian-data-table"
          tableLayout="fixed"
          rowKey="id"
          dataSource={q.data?.items ?? []}
          loading={q.isFetching}
          pagination={false}
          scroll={{ x: 1090 }}
          onChange={(_, __, sorter) => {
            if (!Array.isArray(sorter) && sorter.field)
              change({ sort: (sorter.order === 'ascend' ? '' : '-') + String(sorter.field) })
          }}
          columns={[
            { title: '头像', width: 80, dataIndex: 'avatar_url', render: (v) => <UserAvatar url={v} /> },
            { title: '昵称', width: 160, dataIndex: 'nickname' },
            { title: '生命周期', width: 110, dataIndex: 'lifecycle_state', render: value => value === 'closing' ? '注销处理中' : value === 'cancelled' ? '已注销' : '使用中' },
            { title: '账号类型', width: 110, render: (_, row) => row.account_kind === 'simulated' ? <Tag>模拟作者</Tag> : '普通账号' },
            { title: '手机号', width: 160, dataIndex: 'mobile', render: (v) => v || '未填写' },
            { title: '微信手机号认证', width: 150, dataIndex: 'phone_status', render: (value) => value === 'verified' ? '已验证' : value === 'revoked' ? '已撤回' : '未验证' },
            { title: '所属学校', width: 200, dataIndex: 'school_name', render: (v) => v || '未绑定学校' },
            { title: '发帖数', width: 110, dataIndex: 'post_count', sorter: true },
            {
              title: '创建时间',
              width: 180,
              dataIndex: 'created_at',
              sorter: true,
              render: (v) => formatAdminDateTime(v),
            },
            {
              title: '状态',
              width: 100,
              dataIndex: 'status',
              render: (v) => (
                <Tag color={v === 'banned' ? 'red' : 'green'}>
                  {v === 'banned' ? '封禁' : '正常'}
                </Tag>
              ),
            },
            actionColumn<MiniappUser>({
              width: 100,
              render: (r) => (
                <RowActions
                  label={r.nickname || r.id}
                  actions={[
                    {
                      key: 'detail',
                      label: '详情',
                      onClick: () => {
                        setSelected(r.id)
                        setError('')
                      },
                    },
                  ]}
                />
              ),
            }),
          ]}
        />
      )}
      {enabled && <PaginationControls
        page={filters.page ?? 1}
        more={q.data?.page?.has_more}
        busy={q.isFetching}
        change={(page) => { closeDetail(); setFilters((v) => ({ ...v, page })) }}
      />}
      <Drawer
        title="小程序用户详情"
        size="large"
        open={!!selected}
        onClose={() => { closeDetail(); if (initialAccount) onCloseInitialAccount?.() }}
      >
        {detail.error && <Alert type="error" title={detail.error.message} action={<Button onClick={() => void detail.refetch()}>重试读取</Button>} />}
        {detail.data && (
          <>
            <Descriptions
              column={1}
              items={[
                {
                  key: 'avatar',
                  label: '头像',
                  children: <UserAvatar url={detail.data.avatar_url} />,
                },
                ...[
                  ['用户 ID', detail.data.id],
                  ['昵称', detail.data.nickname],
                  ['手机号', detail.data.mobile || '未填写'],
                  ['微信手机号认证', detail.data.phone_status === 'verified' ? '已验证' : detail.data.phone_status === 'revoked' ? '已撤回' : '未验证'],
                  ['所属学校', detail.data.school_name || '未绑定学校'],
                  ['发帖数', String(detail.data.post_count)],
                  ['创建时间', formatAdminDateTime(detail.data.created_at)],
                  ['状态', detail.data.status === 'normal' ? '正常' : '封禁'],
                ].map(([label, children]) => ({ key: label, label, children })),
              ]}
            />
            <Space wrap>
              {user && (schoolAdmin || platformAdmin) && (!user.lifecycle_state || user.lifecycle_state === 'active') && (
                <Button
                  danger={detail.data.status === 'normal'}
                  disabled={detail.isError || detail.isFetching}
                  onClick={() => startAction(user.status === 'normal' ? 'ban' : 'unban', user)}
                >
                  {user.status === 'normal' ? '封禁账号' : '解除封禁'}
                </Button>
              )}
              {user && platformAdmin && (!user.lifecycle_state || user.lifecycle_state === 'active') && (
                <>
                  {user.account_kind === 'ordinary' && <Button disabled={detail.isError || detail.isFetching} onClick={() => setCreatingBlock(user)}>禁止该微信身份注册</Button>}
                  {onViewSchoolChanges && <Button onClick={() => onViewSchoolChanges(detail.data!.id)}>查看换校申请</Button>}
                  {officialAgent.data?.can_contact && onOfficialContact && <Button onClick={() => onOfficialContact(detail.data!.id)}>管理号联系</Button>}
                  <Button
                    disabled={detail.isError || detail.isFetching}
                    onClick={() => startAction('mobile', user, user.mobile ?? '')}
                  >
                    纠正手机号
                  </Button>
                  <Button
                    disabled={detail.isError || detail.isFetching}
                    onClick={() => startAction('school', user, user.school_id ?? '')}
                  >
                    纠正所属学校
                  </Button>
                </>
              )}
            </Space>
            <h3>状态处置记录</h3>
            {detail.data.history?.map((record, i) => (
              <p key={i}>
                {formatAdminDateTime(record.created_at)} · {record.to === 'banned' ? '封禁' : '解封'} ·{' '}
                {record.reason} · 操作者 {record.actor_id}
              </p>
            ))}
          </>
        )}
      {action && operation && (
        <Modal open title={titles[action]} onCancel={() => { if (!locked.current) closeAction() }} closable={!busy}
          keyboard={!busy} mask={{ closable: false }} footer={<Space>
            <Button disabled={busy} onClick={closeAction}>{reload ? '关闭' : '取消'}</Button>
            <Button type="primary" danger={!reload && action === 'ban'} loading={busy}
              disabled={!reload && (!reason.trim() || ((action === 'school' || action === 'mobile') && !value))}
              onClick={() => void save()}>{reload ? '重试刷新' : titles[action]}</Button>
          </Space>}>
          <Space orientation="vertical" style={{ width: '100%' }}>
                <p>目标账号：{operation.target.nickname} · {operation.target.id} · {operation.target.school_name || '未绑定学校'}</p>
                {error && <Alert type={reload === 'committed' ? 'warning' : 'error'} title={error} />}
                {!reload && <>
                {action === 'ban' && <Alert type="warning" title="将撤销该账号的小程序会话，并禁止同一微信身份重新注册。不会自动下架历史内容，也不影响后台登录身份。" />}
                {action === 'unban' && <Alert type="warning" title="只解除原账号封禁，不解除微信注册禁令，也不恢复旧会话。" />}
                {action === 'mobile' && <p>这里只纠正历史联系号码，不改变微信手机号认证状态，也不授予普通用户发布资格。</p>}
                {action === 'mobile' && (
                  <Input
                    aria-label="新手机号"
                    value={value}
                    maxLength={11}
                    disabled={busy}
                    onChange={(e) => setValue(e.target.value)}
                  />
                )}
                {action === 'school' && (
                  <>
                    <p>不会搬迁历史内容；封禁状态保留，旧小程序会话撤销。实际变更学校会使已有待审换校申请失效，不代表学生证明审核通过。</p>
                    <Select
                      aria-label="新的所属学校"
                      showSearch
                      optionFilterProp="label"
                      popupMatchSelectWidth={false}
                      value={value || undefined}
                      style={{ width: '100%' }}
                      options={schools.map((s) => ({ value: s.id, label: s.name }))}
                      onChange={setValue}
                      disabled={busy}
                    />
                  </>
                )}
                <Input.TextArea
                  aria-label="操作原因"
                  placeholder="请填写原因"
                  value={reason}
                  maxLength={500}
                  disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                />
                </>}
          </Space>
        </Modal>
      )}
      {creatingBlock && platformAdmin && <RegistrationBlockConfirmation target={{ kind: 'create', id: creatingBlock.id, nickname: creatingBlock.nickname, school: creatingBlock.school_name || '未绑定学校' }}
        onClose={() => setCreatingBlock(undefined)} refresh={refresh} />}
      </Drawer>
    </Space>
  )
}
