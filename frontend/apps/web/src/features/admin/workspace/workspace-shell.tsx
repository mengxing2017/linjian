import { Alert, Button, Drawer, Empty, Modal, Select, Tag } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useCallback, useRef, useState } from 'react'
import { navigation, visibleNavigationKeys } from '../../../app/navigation'
import { AppShell } from '../../../app/shell'
import { UnsavedChangesContext } from '../../../shared/unsaved-changes'
import { useSchools } from '../../school-context'
import { StatisticsPage } from '../statistics'
import { MiniappAccountGovernance, MiniappUsers } from '../miniapp-users'
import { DirectMessageModeration, DirectMessageSettingsPage, OfficialWorkbench, useDirectMessageModerator, useDirectMessageSettings } from '../direct-messages'
import { SchoolChanges } from '../school-changes'
import { VerificationQueue } from '../verifications'
import { PlatformMessageAdvertisementReviews } from '../message-advertisements'
import { SourceBindings, SourceConnections } from '../source-access'
import { Accounts, Schools } from './platform'
import { OperationResources, CustomerConfiguration, OperationFeedback, OperationServices, OperationReports, HomeEntryManagement, HomePopups, HotRankingRecommendations, HotRankingConfiguration } from '../operations'
import { BlockedWords } from './blocked-words'
import { SiteSettings } from '../site-settings'
import { MiniappRegistrationSettings } from '../miniapp-registration-settings'
import { LegalDocuments } from '../legal-documents/legal-documents'
import { SchoolWorkspacePage } from './school-workspace-page'
import { MyPermissions } from './my-permissions'
import { browserClient, createSchoolPermissionsClient, identity, type User } from './api'
import { Editor } from './editor'
import { useQuery } from '@tanstack/react-query'
import { SchoolPermissionsContext } from './permissions-context'

export function WorkspaceShell({ user, logout }: { user: User; logout: () => Promise<void> }) {
  const cache = useQueryClient()
  const q = useSchools()
  const [params, setParams] = useSearchParams()
  const [governanceAccount, setGovernanceAccount] = useState<string>()
  const [leavingSession, setLeavingSession] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [profileFooter, setProfileFooter] = useState<HTMLDivElement | null>(null)
  const [profileDirty, setProfileDirty] = useState(false)
  const [profileBusy, setProfileBusy] = useState(false)
  function closeProfile() {
    if (profileBusy) return
    if (profileDirty) Modal.confirm({ title: '放弃未保存的修改？', okText: '放弃修改', cancelText: '继续编辑', onOk: () => { setProfileDirty(false); setProfileOpen(false) } })
    else setProfileOpen(false)
  }
  const dirty = useRef(false)
  const setDirty = useCallback((value: boolean) => {
    dirty.current = value
  }, [])
  const confirmLeave = () =>
    !dirty.current
      ? Promise.resolve(true)
      : new Promise<boolean>((resolve) => {
          Modal.confirm({
            title: '有未保存的修改',
            content: '离开后当前页面的未保存内容将丢失。',
            okText: '离开',
            cancelText: '继续编辑',
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          })
        })
  const guard = async (action: () => void | Promise<void>) => {
    if (await confirmLeave()) await action()
  }
  const selected = params.get('school') ?? ''
  const visibleSchools = q.data?.filter((s) => user.platform_admin || s.status === 'normal')
  const school = visibleSchools?.find((s) => s.id === (selected || visibleSchools[0]?.id))
  const role = school?.status === 'normal' ? user.grants.find((g) => g.school_id === school.id)?.role : undefined
  const authorization = useQuery({ queryKey: ['linjian', 'school-permissions', user.id, school?.id], queryFn: ({ signal }) => createSchoolPermissionsClient(browserClient).mine(school!.id, signal), enabled: Boolean(school), retry: false, staleTime: 0, refetchInterval: !user.platform_admin && ['direct-message-moderation', 'verifications'].includes(params.get('view') ?? '') ? 15_000 : false })
  const effective = authorization.isError ? [] : authorization.data?.effective_permissions ?? []
  const can = (key: string) => user.platform_admin || effective.includes(key)
  const moderator = useDirectMessageModerator(user.id, user.platform_admin)
  const allowedKeys = visibleNavigationKeys(user.platform_admin, role, effective).filter(key =>
    key !== 'direct-message-moderation' || !user.platform_admin || (!moderator.isError && moderator.data?.can_view),
  )
  const requestedTab = params.get('view') ?? allowedKeys[0] ?? ''
  const knownPage = navigation.find(n => n.key === requestedTab)
  const statisticsView = requestedTab === 'statistics' ? 'overview' : requestedTab.replace('statistics-', '')
  const isStatistics = knownPage?.domain === 'statistics'
  const tab = requestedTab
  const directMessageSettings = useDirectMessageSettings(user.id, user.platform_admin && tab === 'official-direct-messages')
  const denied = !allowedKeys.includes(tab)
  const globalScope = knownPage?.scope === 'global' || (user.platform_admin && ['direct-message-moderation', 'verifications'].includes(tab))
  const reportScopePicker = tab === 'operation-reports' && user.platform_admin
  const platformReport = reportScopePicker && params.get('operation-scope') === 'platform'
  const navigate = (key: string, accountId?: string) =>
    void guard(() => {
      setGovernanceAccount(key === 'miniapp-users' && user.platform_admin ? accountId : undefined)
      setParams((previous) => {
        const next = new URLSearchParams(previous)
        next.set('view', key)
        next.delete('subview')
        next.delete('school-change-account')
        return next
      })
    })
  const enterSchool = (id: string, view: string) =>
    void guard(() => setParams({ school: id, view }))
  const refresh = async () => {
    await cache.invalidateQueries({ queryKey: ['schools'] })
    await cache.invalidateQueries({ queryKey: ['business'] })
    await cache.invalidateQueries({ queryKey: ['directory'] })
    await cache.invalidateQueries({ queryKey: ['linjian', 'school-management'] })
  }
  function renderPage() {
    if (tab === 'members' && leavingSession) return <Alert type="info" title="正在退出登录…" />
    if (tab === 'direct-message-moderation' && user.platform_admin && moderator.isPending) return <Alert type="info" title="正在加载私信查阅权限…" />
    if (school && !user.platform_admin && tab !== 'members' && authorization.isPending) return <Alert type="info" title="正在加载本校有效权限…" />
    const fallback = () => navigate(allowedKeys[0] ?? 'posts')
    if (!tab) {
      return q.isPending
        ? <Empty className="empty-state" description="正在加载学校…" />
        : <Alert type="info" title="当前账号没有该学校的后台管理权限，请联系平台管理员。" />
    }
    if (!knownPage) {
      return <Alert type="warning" title="页面不存在" description={<Button onClick={fallback}>返回可用功能</Button>} />
    }
    if (denied) {
      return <Alert type="warning" title="当前账号没有此功能的访问权限" description={
        <>请核对当前学校与角色，或从导航选择已授权功能。<Button onClick={fallback}>返回可用功能</Button></>
      } />
    }
    if (tab === 'members' && !user.platform_admin && school) return <MyPermissions key={JSON.stringify([user.id, school.id])} school={school} accountId={user.id} authorization={authorization} />
    if (isStatistics) return <StatisticsPage key={tab} view={statisticsView as 'overview' | 'content' | 'registration' | 'activity' | 'schools'} user={user} schools={q.data ?? []} onOpenView={(target) => navigate(`statistics-${target}`)} />
    if (tab === 'customer-config' && user.platform_admin) return <CustomerConfiguration />
    if (tab === 'home-shortcuts') return <OperationServices key={school?.id ?? 'platform'} school={school?.id} />
    if (tab === 'home-entry-config' && user.platform_admin && school) return <HomeEntryManagement key={`${user.id}:${school.id}`} school={school.id} />
    if (tab === 'operation-reports') {
      if (leavingSession) return <Alert type="info" title="正在退出登录…" />
      if (!platformReport && q.isPending) return <Empty className="empty-state" description="正在加载学校…" />
      if (!platformReport && !school) return <Empty className="empty-state" description={user.platform_admin ? '请选择学校或切换到平台范围。' : '请选择当前学校。'} />
      const reportSchool = platformReport ? undefined : school?.id
      return <OperationReports key={JSON.stringify([user.id, user.platform_admin, reportSchool])} school={reportSchool} schools={visibleSchools} />
    }
    if (tab === 'group-qrcodes') return <HomePopups key={`${user.id}:${school?.id}`} school={school?.id} platformAdmin={user.platform_admin} />
    if (tab === 'home-banners') return <OperationResources key={`${user.id}:${school?.id}:${tab}`} module={tab} school={school?.id} schoolName={school?.name} platformAdmin={user.platform_admin} schoolAdmin={can('school.profile.update')} />
    if (tab === 'hot-ranking' && school) return <HotRankingRecommendations key={`${user.id}:${school.id}`} school={school.id} />
    if (tab === 'hot-ranking-settings' && school) return <HotRankingConfiguration key={`${user.id}:${school.id}`} school={school.id} />
    if (tab === 'feedback' && school) return <OperationFeedback key={school.id} school={school.id} canDelete={can('operation.feedback.delete')} />
    if (tab === 'miniapp-users') {
      return <MiniappUsers key={JSON.stringify([user.id, school?.id, user.platform_admin, can('school.user.status.update'), governanceAccount])} school={school?.id}
        initialAccount={governanceAccount} onCloseInitialAccount={() => setGovernanceAccount(undefined)}
        operatorId={user.id} onOfficialContact={accountId => void guard(() => setParams({ view: 'official-direct-messages', 'dm-target': accountId }))}
        onViewSchoolChanges={accountId => void guard(() => setParams({ view: 'school-changes', 'school-change-account': accountId }))}
        platformAdmin={user.platform_admin} schoolAdmin={can('school.user.status.update')} schools={q.data ?? []} />
    }
    if (tab === 'source-connections' && user.platform_admin) return <SourceConnections />
    if (tab === 'source-bindings' && school) {
      return <SourceBindings key={school.id} school={school.id} readOnly={!user.platform_admin} />
    }
    if (tab === 'direct-message-moderation') return <DirectMessageModeration key={`${user.id}:${user.platform_admin ? 'platform' : school?.id}`} school={user.platform_admin ? undefined : school?.id} schools={visibleSchools} />
    if (tab === 'verifications' && !user.platform_admin && school) {
      const kinds = (['student', 'merchant'] as const).filter(kind => can(`identity.verification.${kind}.review`))
      if (kinds.length) return <VerificationQueue reviewer={user.id} school={school.id} kinds={kinds} />
    }
    if (user.platform_admin) {
      switch (tab) {
        case 'direct-message-settings':
          return <DirectMessageSettingsPage key={user.id} account={user.id} />
        case 'official-direct-messages':
          return <OfficialWorkbench key={`${user.id}:${params.get('dm-target') ?? ''}`} adminId={user.id} targetAccount={params.get('dm-target') ?? undefined} sendingEnabled={!directMessageSettings.isError && directMessageSettings.data?.enabled === true} />
        case 'message-advertisement-reviews':
          return <PlatformMessageAdvertisementReviews key={user.id} />
        case 'school-changes':
          return <SchoolChanges key={`${user.id}:${params.get('school-change-account') ?? ''}`} reviewerId={user.id} accountId={params.get('school-change-account') ?? undefined}
            onClearAccount={() => void guard(() => setParams(previous => {
              const next = new URLSearchParams(previous)
              next.delete('school-change-account')
              return next
            }))} />
        case 'verifications':
          return <VerificationQueue key={user.id} reviewer={user.id} schools={q.data ?? []} />
        case 'accounts':
          return <Accounts key={tab} administrators={false} user={user} schools={q.data ?? []} />
        case 'administrators':
          return <Accounts key={tab} administrators user={user} schools={q.data ?? []} />
        case 'schools':
          return <Schools schools={q.data ?? []} loading={q.isPending} refresh={refresh} enter={enterSchool} />
        case 'platform-blocked-words':
          return <BlockedWords canEdit platformAdmin={user.platform_admin} />
        case 'site-settings':
          return <SiteSettings key={tab} />
        case 'legal-documents':
          return <LegalDocuments key={tab} />
        case 'miniapp-registration-settings':
          return <MiniappRegistrationSettings key={tab} />
        case 'miniapp-account-governance':
          return <MiniappAccountGovernance key={user.id} onLocate={accountId => navigate('miniapp-users', accountId)} />
      }
    }
    if (q.isPending) return <Empty className="empty-state" description="正在加载学校…" />
    if (!school) {
      return <Empty className="empty-state" description={<>
        <h2>尚未选择学校</h2>
        <p>{user.platform_admin
          ? '请在「学校管理」中创建学校，或选择已有学校。'
          : '请联系管理员为账号分配学校权限。'}</p>
        {user.platform_admin && <Button type="primary" onClick={() => navigate('schools')}>创建学校</Button>}
      </>} />
    }
    return <div className="business-panel" key={`${school.id}-${tab}`}>
      <SchoolWorkspacePage publisherId={user.id} publisher={user.display_name} view={tab} school={school} platformAdmin={user.platform_admin}
        schoolAdmin={role === 'admin'} refresh={refresh} />
    </div>
  }
  return (
    <SchoolPermissionsContext.Provider value={{ platform: user.platform_admin, effective }}><UnsavedChangesContext.Provider value={setDirty}>
      <AppShell
        active={tab}
        onNavigate={navigate}
        username={user.display_name}
        platformAdmin={user.platform_admin}
        allowedKeys={allowedKeys}
        schoolRole={role}
        schoolId={globalScope ? undefined : school?.id}
        onProfile={() => setProfileOpen(true)}
        pageExtra={
          <div className="scope-toolbar">
            <Tag>时间：默认北京时间</Tag>
            {isStatistics ? <Tag>数据统计</Tag> : globalScope ? <Tag>范围：全平台</Tag> : <>
              <div>
                <span className="field-caption">{reportScopePicker ? '报表范围' : '当前学校'}</span>
                <Select
                  aria-label={reportScopePicker ? '报表范围' : '当前学校'}
                  className="school-select"
                  loading={q.isPending}
                  showSearch
                  optionFilterProp="label"
                  popupMatchSelectWidth={false}
                  value={platformReport ? 'platform' : school?.id}
                  options={[
                    ...(reportScopePicker ? [{ value: 'platform', label: '平台范围' }] : []),
                    ...(visibleSchools?.map((s) => ({ value: s.id, label: s.name })) ?? []),
                  ]}
                  placeholder="选择学校"
                  onChange={(s) => void guard(async () => {
                    if (reportScopePicker) {
                      setParams((previous) => {
                        const next = new URLSearchParams(previous)
                        if (s === 'platform') next.set('operation-scope', 'platform')
                        else {
                          next.delete('operation-scope')
                          next.set('school', s)
                        }
                        return next
                      })
                      return
                    }
                    await cache.cancelQueries()
                    cache.removeQueries({ queryKey: ['business'] })
                    cache.removeQueries({ queryKey: ['linjian'] })
                    setParams((previous) => {
                      const next = new URLSearchParams(previous)
                      next.set('school', s)
                      return next
                    })
                  })}
                />
              </div>
            </>}
          </div>
        }
        onLogout={async () => {
          if (!(await confirmLeave())) return
          setLeavingSession(true)
          try { await logout() } finally { setLeavingSession(false) }
        }}
      >
        {q.error && <Alert type="error" title={q.error.message} showIcon />}
        {renderPage()}
        <Drawer open={profileOpen} title="个人中心" onClose={closeProfile} closable={!profileBusy} keyboard={!profileBusy} mask={{ closable: !profileBusy }} footer={<div ref={setProfileFooter} />} destroyOnHidden>
          <Editor
            fields={[{ name: 'display_name', title: '昵称', value: user.display_name }]}
            submit="保存"
            footer={profileFooter} onCancel={closeProfile} onDirtyChange={setProfileDirty} onBusyChange={setProfileBusy}
            success="昵称已更新"
            onSave={({ display_name }) => identity.profile(display_name)}
            onSaved={async () => {
              await Promise.all([
                cache.invalidateQueries({ queryKey: ['session'] }, { throwOnError: true }),
                cache.invalidateQueries({ queryKey: ['accounts'] }, { throwOnError: true }),
              ])
              setProfileDirty(false)
              setProfileOpen(false)
            }}
          />
        </Drawer>
      </AppShell>
    </UnsavedChangesContext.Provider></SchoolPermissionsContext.Provider>
  )
}
