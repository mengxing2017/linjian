import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Select, Space, Table, Tag, type TableColumnsType } from 'antd'
import { useSchoolPermission } from '../workspace/permissions-context'
import { LocalDateTimePicker } from '../../../shared/date-picker'
import { formatLocalDateTime } from '../../../shared/format-date'
import { ThumbnailGallery } from '../../../shared/image-thumbnail'
import { notifySuccess } from '../../../shared/notify'
import { PaginationControls } from '../../../shared/pagination-controls'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { actionColumn, RowActions } from '../../../shared/row-actions'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { operationsApi as api, type Filters, type OperationResource } from './api'
import { HomeBannerEditor } from './home-banner-editor'
import { bannerLocalTime, bannerTiming, isBannerConflict, nextBannerBoundary } from './home-banner-state'
import './home-banners.css'

type Scope = 'school' | 'platform'
type Advanced = Pick<Filters, 'action' | 'starts_at' | 'ends_at'>
type Grants = { create: boolean; update: boolean; delete: boolean }
type BannerProps = { school?: string; schoolName?: string; platformAdmin: boolean }
const moduleName = 'home-banners'
const pageSize = 20
const toIso = (value: string) => value ? new Date(value).toISOString() : undefined

export function HomeBanners(props: BannerProps) {
  return <BannerAccess key={`${props.school}:${props.platformAdmin}`} {...props} />
}

function BannerAccess({ school, schoolName, platformAdmin }: BannerProps) {
  const can = useSchoolPermission()
  const [scope, setScope] = useState<Scope>(() => !school || new URLSearchParams(window.location.search).get('scope') === 'platform' ? 'platform' : 'school')
  if (!platformAdmin && (!school || !can('operation.banner.read'))) return <Alert type="warning" title="尚未获得此项权限，请联系平台管理员授权。" />

  const grants: Grants = {
    create: platformAdmin || (scope === 'school' && can('operation.banner.create')),
    update: platformAdmin || (scope === 'school' && can('operation.banner.update')),
    delete: platformAdmin || (scope === 'school' && can('operation.banner.delete')),
  }
  return <BannerScope key={`${scope}:${grants.create}:${grants.update}:${grants.delete}`} activeSchool={school} schoolName={schoolName}
    selected={scope === 'platform' && platformAdmin ? undefined : school} defaults={scope === 'platform' && !platformAdmin}
    scope={scope} setScope={setScope} grants={grants} />
}

function BannerScope({ activeSchool, schoolName, selected, defaults, scope, setScope, grants }: {
  activeSchool?: string; schoolName?: string; selected?: string; defaults: boolean; scope: Scope; setScope: (scope: Scope) => void; grants: Grants
}) {
  const [filters, setFilters] = useState<Filters>({ page: 1, size: pageSize })
  const [advanced, setAdvanced] = useState<Advanced>({})
  const [more, setMore] = useState(false)
  const [editor, setEditor] = useState<{ item?: OperationResource }>()
  const [rules, setRules] = useState(false)
  const [problem, setProblem] = useState<{ message: string; refresh?: boolean }>()
  const [removal, setRemoval] = useState<OperationResource>()
  const [deleting, setDeleting] = useState(false)
  const deletePending = useRef(false)
  const capture = useOperationScope(`${activeSchool}:${selected}:${moduleName}:${scope}`)
  const [clock, setClock] = useState(() => Date.now())
  const list = useQuery({ queryKey: ['linjian', 'operations', moduleName, activeSchool, selected, scope, filters],
    queryFn: ({ signal }) => api.list(selected, moduleName, { ...filters, defaults }, signal) })
  const now = Math.max(Date.now(), clock)
  const boundary = nextBannerBoundary(list.data?.items ?? [], now)
  useEffect(() => {
    if (!Number.isFinite(boundary)) return
    const tick = () => setClock(Date.now())
    const handle = window.setTimeout(tick, Math.max(1, Math.min(boundary - Date.now(), 2 ** 31 - 1)))
    return () => window.clearTimeout(handle)
  }, [boundary, clock])

  const platform = scope === 'platform'
  const scopeName = platform ? '平台默认' : schoolName ?? list.data?.items[0]?.school_name ?? '当前学校'
  const readOnly = !!editor && (editor.item ? !grants.update : !grants.create)
  const appliedCount = [filters.action, filters.starts_at, filters.ends_at].filter(Boolean).length
  const hasFilters = Boolean(filters.search || filters.status || appliedCount)
  const page = filters.page ?? 1
  function filter(change: Partial<Filters>) {
    setFilters(previous => ({ ...previous, ...change, page: 1 }))
  }

  async function refreshList(afterDelete = false) {
    const active = capture()
    const result = await list.refetch({ throwOnError: true })
    if (afterDelete && active() && result.data && !result.data.items.length && page > 1) {
      setFilters(previous => previous === filters ? { ...previous, page: page - 1 } : previous)
    }
  }

  async function removeBanner() {
    if (!grants.delete || !removal || deletePending.current) return
    const active = capture()
    deletePending.current = true
    setDeleting(true)
    setProblem(undefined)
    try {
      await api.remove(selected, moduleName, removal.id, removal.revision)
      if (!active()) return
      setRemoval(undefined)
      notifySuccess('广告已删除')
      await refreshAfterWrite(() => refreshList(true), () => {
        if (active()) setProblem({ message: '广告已删除，列表刷新失败，请重试读取。', refresh: true })
      })
    } catch (failure) {
      if (!active()) return
      setRemoval(undefined)
      setProblem(isBannerConflict(failure)
        ? { message: '广告已变更，请刷新列表并核对后再删除。', refresh: true }
        : { message: failure instanceof Error ? failure.message : '删除失败' })
    } finally {
      deletePending.current = false
      if (active()) setDeleting(false)
    }
  }

  const columns: TableColumnsType<OperationResource> = [
    { title: '广告', width: 210, render: (_, item) => <div className="home-banner-material">
      {item.image_url ? <ThumbnailGallery sources={[item.image_url]} label={item.title} width={72} height={24} /> : <span className="home-banner-thumb-empty">缺素材</span>}
      <div><strong>{item.title}</strong><small>顺序 {item.sort_order}</small></div>
    </div> },
    { title: '配置状态', width: 100, render: (_, item) => {
      const timing = bannerTiming(item, now)
      return <div className="home-banner-states">
        {timing && <Tag color={timing === '时段内' ? 'success' : timing === '待开始' ? 'processing' : 'default'}>{timing}</Tag>}
        {item.needs_repair && <Tag color="warning">待修复</Tag>}
      </div>
    } },
    { title: '展示时间（本地）', width: 176, render: (_, item) => item.starts_at || item.ends_at
      ? <div className="home-banner-numbers"><div>起 {formatLocalDateTime(item.starts_at, '不限')}</div><div>止 {formatLocalDateTime(item.ends_at, '不限')}</div></div> : '不限时' },
    { title: '详情入口', width: 114, render: (_, { action }) => action.kind === 'none' ? '无详情入口' : action.page === 'feed' ? '原小程序首页入口（已停用）' : <>
      本校帖子<small className="home-banner-target" title={action.object_id ?? undefined}>{action.object_id ?? '—'}</small>
    </> },
    { title: '累计效果', width: 110, render: (_, item) => <div className="home-banner-numbers"><div>曝光 {item.views.toLocaleString()}</div><div>点击 {item.clicks.toLocaleString()}</div></div> },
    actionColumn<OperationResource>({ width: 120, render: item => <RowActions label={item.title} actions={[
      { key: 'editor', label: grants.update ? '编辑' : '查看', onClick: () => setEditor({ item }) },
      ...(grants.delete ? [{ key: 'delete', label: '删除', danger: true, disabled: Boolean(problem?.refresh), onClick: () => setRemoval(item) }] : []),
    ]} /> }),
  ]

  return <section className="home-banners" aria-label="首页广告管理">
    <div className="home-banner-heading"><p>管理小程序首页轮播横幅、展示时间和详情入口。</p>
      {grants.create && <Button type="primary" onClick={() => setEditor({})}>新建广告</Button>}</div>
    <div className="home-banner-panel">
      <div className="home-banner-bar home-banner-scope">
        <div role="group" aria-label="配置范围">
          {activeSchool && <Button type="text" aria-pressed={!platform} onClick={() => setScope('school')}>当前学校</Button>}
          <Button type="text" aria-pressed={platform} onClick={() => setScope('platform')}>平台默认</Button>
        </div>
        <span>{scopeName}{defaults ? ' · 只读' : ''}</span>
      </div>
      <div className="home-banner-bar home-banner-summary">
        <span>{platform ? '平台默认配置 · 独立 9 条上限；在本校有效广告之后补位。' : '本校配置 · 最多 9 条；有效广告优先参与展示。'}</span>
        <Button type="link" onClick={() => setRules(true)}>展示规则</Button>
      </div>
      <div className="home-banner-bar home-banner-filters">
        <Input aria-label="搜索广告标题" placeholder="搜索广告标题" allowClear value={filters.search ?? ''} onChange={event => filter({ search: event.target.value || undefined })} />
        <Select aria-label="启用状态" value={filters.status ?? ''} options={[
          { value: '', label: '全部启用状态' }, { value: 'normal', label: '已启用' }, { value: 'hidden', label: '已隐藏' },
        ]} onChange={status => filter({ status: status || undefined })} />
        <Button aria-expanded={more} aria-controls="home-banner-advanced" onClick={() => setMore(!more)}>更多筛选{appliedCount ? ` · ${appliedCount}` : ''}</Button>
        <Button className="home-banner-reset" onClick={() => { setAdvanced({}); setFilters({ page: 1, size: pageSize }) }}>重置</Button>
      </div>
      <form id="home-banner-advanced" className="home-banner-advanced" hidden={!more} onSubmit={event => { event.preventDefault(); filter(advanced) }}>
        <div className="home-banner-advanced-fields">
          <label>详情入口<Select aria-label="详情入口" value={advanced.action ?? ''} options={[
            { value: '', label: '不限' }, { value: 'none', label: '无详情入口' }, { value: 'internal_page', label: '有站内入口' },
          ]} onChange={action => setAdvanced(previous => ({ ...previous, action: action || undefined }))} /></label>
          <label>开始时间不早于<LocalDateTimePicker aria-label="开始时间不早于" value={bannerLocalTime(advanced.starts_at)} onChange={value => setAdvanced(previous => ({ ...previous, starts_at: toIso(value) }))} /></label>
          <label>结束时间不晚于<LocalDateTimePicker aria-label="结束时间不晚于" value={bannerLocalTime(advanced.ends_at)} onChange={value => setAdvanced(previous => ({ ...previous, ends_at: toIso(value) }))} /></label>
        </div>
        <Space wrap><Button type="primary" htmlType="submit">应用筛选</Button><small>不限时的记录不匹配对应时间条件。</small></Space>
      </form>
      {(problem || list.error) && <div className="home-banner-errors"><Alert type="error" title={problem?.message ?? list.error?.message}
        action={(problem?.refresh || list.error) && <Button loading={list.isFetching} onClick={() => {
          const active = capture()
          void refreshAfterWrite(() => refreshList(true), () => {}).then(success => { if (active() && success) setProblem(undefined) })
        }}>重试读取</Button>} /></div>}
      <Table className="linjian-data-table home-banner-table" tableLayout="fixed" rowKey="id" loading={list.isFetching}
        columns={columns} scroll={{ x: 830 }} dataSource={list.data?.items ?? []} pagination={false}
        locale={{ emptyText: list.isPending || list.isError ? '—' : hasFilters ? '没有符合条件的广告' : '暂无广告' }} />
      <div className="home-banner-bar home-banner-count"><span aria-live="polite">{list.data ? `当前显示 ${list.data.items.length} 条` : ''}</span>
        <span>效果为{platform ? '平台广告跨学校累计次数' : '本校广告累计次数'}</span></div>
      {list.data && (page > 1 || list.data.page?.has_more) && <div className="home-banner-pagination">
        <PaginationControls page={page} more={list.data.page?.has_more} busy={list.isFetching} subject="首页广告" change={next => setFilters(previous => ({ ...previous, page: next }))} />
      </div>}
    </div>
    <Modal open={rules} title="展示规则" footer={null} onCancel={() => setRules(false)}>
      <p>本校有效广告优先，平台默认补位，小程序首页合计最多 9 条。各范围内顺序值越大越靠前。</p>
      <p>每所学校与平台默认各最多保留 9 条。隐藏、待开始、已到期、待修复的记录只要未删除就仍占名额。</p>
      <p>「时段内」表示广告已启用、处于展示时段且无待修复标记，不保证每个用户实际看到。平台默认素材的效果跨学校累计。</p>
    </Modal>
    <Modal open={!!removal} title="删除广告" okText="确认删除" cancelText="取消" okButtonProps={{ danger: true }}
      confirmLoading={deleting} onCancel={() => { if (!deletePending.current) setRemoval(undefined) }} onOk={() => void removeBanner()}>
      <p>确认删除「{removal?.title}」（{scopeName}）？</p><p>删除后不再参与展示并释放该范围名额；历史统计保留。此操作不可撤销。</p>
    </Modal>
    {editor && <HomeBannerEditor item={editor.item} school={selected} scopeName={scopeName} readOnly={readOnly} close={() => setEditor(undefined)} refresh={refreshList} />}
  </section>
}
