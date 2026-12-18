import { useRef, useState } from 'react'
import { Alert, Button, Card, Input, Modal, Tag } from 'antd'
import type { InputRef } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { formatAdminDateTime } from '../../../shared/format-date'
import { directMessagesApi, type DirectMessageModerator, type DirectMessageModeratorStatus, type DirectMessageSettingsChange } from './api'
import './settings.css'

const settingsKey = (account: string) => ['linjian', 'direct-message-settings', account]
const moderatorKey = (account: string) => ['linjian', 'direct-message-moderator', account]
const rosterKey = (account: string) => ['linjian', 'direct-message-moderators', account]
const filters = [{ value: 'all', label: '全部' }, { value: 'granted', label: '已授权' }, { value: 'ungranted', label: '未授权' }] as const

export function useDirectMessageModerator(account: string, enabled: boolean) {
  return useQuery({
    queryKey: moderatorKey(account), enabled, retry: false, refetchInterval: 15_000,
    queryFn: ({ signal }) => directMessagesApi.moderator(account, signal),
  })
}

export function useDirectMessageSettings(account: string, enabled = true) {
  return useQuery({
    queryKey: settingsKey(account), enabled, retry: false, refetchInterval: 10_000,
    queryFn: ({ signal }) => directMessagesApi.settings(signal),
  })
}

type SettingsConfirmation = {
  title: string
  detail: string
  button: string
  value: DirectMessageSettingsChange
}

export function DirectMessageSettingsPage({ account }: { account: string }) {
  const cache = useQueryClient()
  const settings = useDirectMessageSettings(account)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<DirectMessageModeratorStatus>('all')
  const [cursors, setCursors] = useState<string[]>([])
  const searchField = useRef<InputRef>(null)
  const keyword = search.trim()
  const roster = useQuery({
    queryKey: [...rosterKey(account), keyword, status, cursors.at(-1)],
    retry: false,
    queryFn: ({ signal }) => directMessagesApi.moderators({ search: keyword, status }, cursors.at(-1), signal),
  })
  const [settingConfirmation, setSettingConfirmation] = useState<SettingsConfirmation>()
  const [settingsBusy, setSettingsBusy] = useState(false)
  const settingFlight = useRef(false)
  const [settingsError, setSettingsError] = useState('')
  const [grant, setGrant] = useState<{ target: DirectMessageModerator; canView: boolean }>()
  const [grantBusy, setGrantBusy] = useState(false)
  const grantFlight = useRef(false)
  const [grantError, setGrantError] = useState('')
  const focusSearch = useRef(false)
  const [notice, setNotice] = useState('')
  const state = settings.isError ? undefined : settings.data
  const nextCursor = roster.data?.next_cursor

  async function saveSettings(value: DirectMessageSettingsChange) {
    if (settingFlight.current) return
    settingFlight.current = true
    setSettingsBusy(true)
    setSettingsError('')
    setNotice('')
    try {
      const queryKey = settingsKey(account)
      await cache.cancelQueries({ queryKey })
      const current = await directMessagesApi.setSettings(value)
      await cache.cancelQueries({ queryKey })
      cache.setQueryData(queryKey, current)
      if (value.include_prior_history === undefined) setNotice(current.enabled ? '全站私信已开启。' : '全站私信已关闭。')
      else setNotice(current.include_prior_history ? '上线前留存正文已纳入查阅范围。' : '上线前正文已移出查阅范围。')
    } catch (cause) {
      const conflict = typeof cause === 'object' && cause !== null && 'status' in cause && cause.status === 409
      setSettingsError(conflict ? '设置已被更新，请查看当前状态后重新确认。' : '设置保存失败，请查看当前状态后重试。')
      await settings.refetch()
    } finally {
      setSettingConfirmation(undefined)
      settingFlight.current = false
      setSettingsBusy(false)
    }
  }

  async function saveGrant() {
    if (!grant || grantFlight.current) return
    const { target, canView } = grant
    grantFlight.current = true
    setGrantBusy(true)
    setGrantError('')
    setNotice('')
    try {
      const result = await directMessagesApi.setModerator(target.id, canView)
      if (target.id === account) {
        const queryKey = moderatorKey(account)
        await cache.cancelQueries({ queryKey })
        cache.setQueryData(queryKey, result)
        void cache.invalidateQueries({ queryKey })
      }
      focusSearch.current = status !== 'all' && result.can_view !== (status === 'granted')
      await cache.invalidateQueries({ queryKey: rosterKey(account) })
      setNotice(result.can_view ? `已授予 ${target.username} 查阅权限。` : `已撤销 ${target.username} 的查阅权限。`)
      setGrant(undefined)
    } catch {
      setGrantError('查阅授权保存失败。请重试，或关闭窗口后重新查询。')
    } finally {
      grantFlight.current = false
      setGrantBusy(false)
    }
  }

  return <div className="direct-message-settings">
    {notice && <div role="status"><Alert type="success" title={notice} showIcon /></div>}
    <Card className="dm-settings-service">
      <div className="dm-settings-summary">
        <div>
          <div className="dm-settings-title">
            <h2>全站私信</h2>
            {state && <Tag color={state.enabled ? 'success' : 'error'}>{state.enabled ? '已开启' : '已关闭'}</Tag>}
          </div>
          {state && <p>最近切换时间 <time dateTime={state.changed_at}>{formatAdminDateTime(state.changed_at)}</time></p>}
        </div>
        {state?.enabled && <Button type="primary" danger loading={settingsBusy} onClick={() => void saveSettings({ enabled: false, revision: state.revision })}>一键关闭私信</Button>}
        {state && !state.enabled && <Button type="primary" disabled={settingsBusy} onClick={() => setSettingConfirmation({
          title: '重新开启全站私信', detail: '所有学校将恢复普通私信和管理号私信。', button: '确认开启',
          value: { enabled: true, revision: state.revision },
        })}>开启私信</Button>}
      </div>
      {settings.isPending && <p role="status">正在读取私信设置…</p>}
      {settings.isError && <Alert type="error" title="私信设置读取失败" action={<Button loading={settings.isFetching} onClick={() => void settings.refetch()}>重试</Button>} />}
      {settingsError && <Alert type="error" title={settingsError} />}
      <p className="dm-settings-impact">关闭覆盖所有学校，停用普通私信和管理号私信。小程序隐藏私信入口，获授权管理员仍可按权限查阅留存正文。</p>
    </Card>
    <Card>
      <div className="dm-settings-heading">
        <h2 id="dm-roster-title">平台私信查阅授权</h2>
        <p>管理有效平台管理员的全站私信查阅权限。查阅正文须填写原因并记录审计。</p>
      </div>
      <div className="dm-settings-toolbar">
        <Input ref={searchField} aria-label="搜索姓名或登录账号" placeholder="搜索姓名或登录账号" value={search} maxLength={100} allowClear onChange={event => {
          if (event.target.value.trim() !== keyword) setCursors([])
          setSearch(event.target.value)
        }} />
        <div className="dm-settings-filters" role="group" aria-label="查阅授权状态">
          {filters.map(filter => <Button key={filter.value} aria-pressed={status === filter.value} type={status === filter.value ? 'primary' : 'default'} onClick={() => {
            if (status !== filter.value) setCursors([])
            setStatus(filter.value)
          }}>{filter.label}</Button>)}
        </div>
      </div>
      {roster.isPending && <p role="status">正在读取管理员名单…</p>}
      {roster.isError && <Alert type="error" title="管理员名单读取失败" action={<Button loading={roster.isFetching} onClick={() => void roster.refetch()}>重试</Button>} />}
      {!roster.isError && roster.data && <>
        {roster.data.items.length > 0 ? <table className="dm-settings-roster" aria-labelledby="dm-roster-title">
          <thead><tr><th scope="col">管理员</th><th scope="col">查阅权限</th><th scope="col">操作</th></tr></thead>
          <tbody>{roster.data.items.map(target => {
            const name = target.display_name.trim() || target.username
            const action = target.can_view ? '撤销授权' : '授予权限'
            return <tr key={target.id}>
              <td><strong>{name}</strong>{target.id === account && <span className="dm-settings-current">（当前账号）</span>}
                {name !== target.username && <span className="dm-settings-username">{target.username}</span>}</td>
              <td><Tag color={target.can_view ? 'success' : 'default'}>{target.can_view ? '已授权' : '未授权'}</Tag></td>
              <td><Button type="link" danger={target.can_view} aria-label={`${action} ${target.username}`} onClick={() => {
                setGrantError('')
                setGrant({ target, canView: !target.can_view })
              }}>{action}</Button></td>
            </tr>
          })}</tbody>
        </table> : <p role="status">{keyword || status !== 'all' || cursors.length ? '没有符合条件的管理员。' : '暂无有效平台管理员。'}</p>}
      </>}
      {(cursors.length > 0 || (nextCursor && !roster.isError)) && <div className="dm-settings-pagination">
        <Button disabled={cursors.length === 0} onClick={() => setCursors(cursors.slice(0, -1))}>上一页</Button>
        <span>第 {cursors.length + 1} 页</span>
        <Button disabled={!nextCursor || roster.isError} onClick={() => { if (nextCursor) setCursors([...cursors, nextCursor]) }}>下一页</Button>
      </div>}
    </Card>
    <Card>
      <div className="dm-settings-summary">
        <div>
          <div className="dm-settings-title">
            <h2>上线前历史正文</h2>
            {state && <Tag color={state.include_prior_history ? 'success' : 'default'}>{state.include_prior_history ? '已纳入' : '未纳入'}</Tag>}
          </div>
          <p>适用于私信监管上线前发送、当前仍在保留期内的正文。</p>
        </div>
        {state && <Button disabled={settingsBusy} onClick={() => setSettingConfirmation({
          title: state.include_prior_history ? '移出上线前历史正文' : '将上线前历史正文纳入查阅范围',
          detail: state.include_prior_history ? '常规监管查阅将移除上线前正文。' : '获授权的管理员可在其监管范围内查阅仍在保留期的上线前私信正文。',
          button: state.include_prior_history ? '确认移出' : '确认纳入',
          value: { enabled: state.enabled, revision: state.revision, include_prior_history: !state.include_prior_history },
        })}>{state.include_prior_history ? '移出查阅范围' : '纳入查阅范围'}</Button>}
      </div>
    </Card>
    <Modal open={Boolean(settingConfirmation)} title={settingConfirmation?.title} okText={settingConfirmation?.button} cancelText="取消"
      confirmLoading={settingsBusy} okButtonProps={{ disabled: !state }} onCancel={() => { if (!settingFlight.current) setSettingConfirmation(undefined) }}
      onOk={() => { if (settingConfirmation && state) void saveSettings(settingConfirmation.value) }}>
      <p>{settingConfirmation?.detail}</p>
    </Modal>
    <Modal open={Boolean(grant)} title={grant?.canView ? '授予查阅权限' : '撤销查阅权限'}
      okText={grant?.canView ? '确认授权' : '确认撤销'} cancelText="取消" okButtonProps={{ danger: !grant?.canView }}
      confirmLoading={grantBusy} onOk={() => void saveGrant()} onCancel={() => { if (!grantFlight.current) setGrant(undefined) }}
      afterClose={() => { if (focusSearch.current) searchField.current?.focus(); focusSearch.current = false }}>
      {grant && <p><strong>{grant.target.display_name.trim() || grant.target.username}</strong>（{grant.target.username}）
        {grant.canView ? '将可以查阅全站私信留存正文。' : '将失去全站私信留存正文的查阅权限。'}</p>}
      {grantError && <Alert type="error" title={grantError} />}
    </Modal>
  </div>
}
