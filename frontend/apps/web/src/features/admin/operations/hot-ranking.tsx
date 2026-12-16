import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Empty, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd'
import { useRef, useState } from 'react'
import { useSchoolPermission } from '../workspace/permissions-context'
import { hotRankingApi as api, type HotRankingCandidate, type HotRankingPeriod, type HotRankingPreview, type HotRankingRecommendation, type HotRankingRecommendationInput, type HotRankingSettings, type HotRankingStatus } from './api'

const periods = ['week', 'month'] as const
const labels = { week: '周榜', month: '月榜' }
const statusLabels: Record<HotRankingStatus, string> = {
  scheduled: '待生效', active: '生效中', expired: '已到期', withdrawn: '已撤下', invalidated: '已失效',
}
const localDate = (value: string) => {
  const date = new Date(value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}
const iso = (value: string) => value ? new Date(value).toISOString() : undefined
const showDate = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false })
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请重试'
const editable = (item: HotRankingRecommendation) => item.status === 'active' || item.status === 'scheduled'

function Preview({ value }: { value?: HotRankingPreview }) {
  if (!value) return null
  return <Space direction="vertical" style={{ display: 'flex' }}>
    <span>模拟时间 {showDate(value.at)} · 数据基准 {showDate(value.observed_at)} · 可用推荐名额 {value.available_slots}</span>
    {value.position !== null && <Tag color="blue">预计第 {value.position} 名</Tag>}
    {!!value.conflicts.length && <Alert type="warning" message="推荐时间重叠或超出名额" description={value.conflicts.join('、')} />}
    <Table<HotRankingPreview['items'][number]> size="small" rowKey="id" dataSource={value.items} pagination={false} locale={{ emptyText: '本周期暂无上榜帖子' }} columns={[
      { title: '名次', dataIndex: 'rank', width: 70 },
      { title: '帖子', dataIndex: 'display_label' },
      { title: '来源', render: (_, item) => item.recommended ? <Tag color="blue">人工推荐</Tag> : '自然上榜' },
      { title: '点赞', dataIndex: 'like_count' }, { title: '评论', dataIndex: 'comment_count' },
    ]} />
  </Space>
}

function RecommendationEditor({ school, period, item, onSave, onClose, onReload }: {
  school: string; period: HotRankingPeriod; item?: HotRankingRecommendation; onSave: () => Promise<void>; onClose: () => void;
  onReload: () => Promise<HotRankingRecommendation | undefined>
}) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [start, setStart] = useState(item ? localDate(item.starts_at) : '')
  const [end, setEnd] = useState(item ? localDate(item.ends_at) : '')
  const [priority, setPriority] = useState(item?.priority ?? 1)
  const [reason, setReason] = useState(item?.reason ?? '')
  const [preview, setPreview] = useState<HotRankingPreview>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [revision, setRevision] = useState(item?.revision)
  const pending = useRef(false)
  const candidates = useQuery({ queryKey: ['linjian', 'hot-ranking', school, 'candidates', search], enabled: !item && !!search,
    queryFn: ({ signal }) => api.candidates(school, search, signal) })

  async function submit(simulate: boolean) {
    if (pending.current) return
    const postId = item?.post_id ?? selected
    const startsAt = item && start === localDate(item.starts_at) ? item.starts_at : iso(start)
    const endsAt = item && end === localDate(item.ends_at) ? item.ends_at : iso(end)
    if (!postId || !endsAt || !reason.trim() || Date.parse(endsAt) <= Math.max(Date.now(), startsAt ? Date.parse(startsAt) : 0)) {
      setFailure('请选择帖子、填写理由，并设置有效的结束时间')
      return
    }
    const input: HotRankingRecommendationInput = { period, post_id: postId, starts_at: startsAt, ends_at: endsAt, priority, reason, revision }
    setFailure('')
    pending.current = true
    setBusy(true)
    try {
      if (simulate) setPreview(await api.previewDraft(school, { period, at: startsAt && Date.parse(startsAt) > Date.now() ? startsAt : undefined, recommendation: input, recommendation_id: item?.id }))
      else {
        await api.saveRecommendation(school, input, item?.id)
        await onSave()
        onClose()
      }
    } catch (error) { setFailure(errorMessage(error)) } finally { pending.current = false; setBusy(false) }
  }

  async function reload() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      const latest = await onReload()
      if (!latest || !editable(latest)) {
        setFailure('当前筛选下找不到可编辑的推荐，请关闭后重新选择记录')
        return
      }
      setRevision(latest.revision)
      setPreview(undefined)
      setFailure(`已加载版本 ${latest.revision}，请核对线上顺序 ${latest.priority} 和时间 ${showDate(latest.starts_at)} 至 ${showDate(latest.ends_at)} 后再发布`)
    } catch (error) { setFailure(errorMessage(error)) } finally { pending.current = false; setBusy(false) }
  }

  return <Modal open title={item ? '编辑推荐' : '推荐帖子上榜'} onCancel={onClose} closable={!busy} maskClosable={!busy}
    footer={<Space><Button disabled={busy} onClick={onClose}>取消</Button><Button disabled={busy} onClick={() => void submit(true)}>发布前预览</Button><Button type="primary" loading={busy} onClick={() => void submit(false)}>发布推荐</Button></Space>}>
    <Space direction="vertical" style={{ display: 'flex' }} onChange={() => setPreview(undefined)}>
      {failure && <Alert type="error" message={failure} />}
      {item && failure && <Button disabled={busy} onClick={() => void reload()}>加载最新推荐版本</Button>}
      {item ? <span>帖子 {item.post_id}</span> : <>
        <Input.Search aria-label="搜索本校帖子" placeholder="按标题或帖子 ID 查找" maxLength={100} loading={candidates.isFetching} onSearch={value => setSearch(value.trim())} />
        {candidates.error && <Alert type="error" message={errorMessage(candidates.error)} />}
        <Select<string> aria-label="选择帖子" placeholder="选择帖子" style={{ width: '100%' }} value={selected || undefined}
          options={candidates.data?.items.map((post: HotRankingCandidate) => ({ value: post.id, label: `${post.title || post.id}${post.eligible ? '' : '（当前不可公开推荐）'}`, disabled: !post.eligible }))}
          onChange={value => { setSelected(value); setPreview(undefined) }} />
      </>}
      <label>开始时间（留空立即生效）<Input type="datetime-local" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>结束时间<Input type="datetime-local" value={end} onChange={event => setEnd(event.target.value)} /></label>
      <label>优先顺序（数字越小越靠前） <InputNumber min={1} max={9999} precision={0} value={priority} onChange={value => { setPriority(value ?? 1); setPreview(undefined) }} /></label>
      <label>推荐理由<Input.TextArea maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <Preview value={preview} />
    </Space>
  </Modal>
}

export function HotRankingManagement({ school, schoolName }: { school: string; schoolName: string }) {
  const canManage = useSchoolPermission()('operation.hot-ranking.manage')
  const queryClient = useQueryClient()
  const [period, setPeriod] = useState<HotRankingPeriod>('week')
  const [status, setStatus] = useState<HotRankingStatus>()
  const [page, setPage] = useState(1)
  const [draft, setDraft] = useState<HotRankingSettings>()
  const [editing, setEditing] = useState<HotRankingRecommendation | null>()
  const [at, setAt] = useState('')
  const [draftPreview, setDraftPreview] = useState<HotRankingPreview>()
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const key = ['linjian', 'hot-ranking', school]
  const settings = useQuery({ queryKey: [...key, 'settings'], queryFn: ({ signal }) => api.settings(school, signal) })
  const recommendations = useQuery({ queryKey: [...key, 'recommendations', period, status, page], queryFn: ({ signal }) => api.recommendations(school, period, page, status, signal) })
  const preview = useQuery({ queryKey: [...key, 'preview', period, at], queryFn: ({ signal }) => api.preview(school, period, iso(at), signal) })
  const current = draft ?? settings.data
  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: key }) }
  function changeSettings(patch: Partial<HotRankingSettings>) {
    if (!current) return
    const next = { ...current, ...patch }
    if (next.week_enabled !== next.month_enabled) next.default_period = next.week_enabled ? 'week' : 'month'
    else if (!next.week_enabled) next.default_period = null
    setDraft(next)
    setDraftPreview(undefined)
  }
  async function run(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setFailure('')
    setBusy(true)
    try { await action() } catch (error) { setFailure(errorMessage(error)) } finally { pending.current = false; setBusy(false) }
  }

  return <section aria-label="本校热榜管理">
    <Space direction="vertical" style={{ display: 'flex' }}>
      <h2>本校热榜管理 · {schoolName}</h2>
      {(failure || settings.error || recommendations.error || preview.error) && <Alert type="error" message={failure || errorMessage(settings.error ?? recommendations.error ?? preview.error)} />}
      {current && <Space wrap>
        {periods.map(option => <Space key={option}>
          <Checkbox disabled={!canManage || busy} checked={current[`${option}_enabled`]} onChange={event => changeSettings({ [`${option}_enabled`]: event.target.checked })}>
            启用{labels[option]}
          </Checkbox>
          <InputNumber aria-label={`${labels[option]}展示条数`} min={1} max={20} precision={0} disabled={!canManage || busy} value={current[`${option}_limit`]}
            onChange={value => { if (value !== null) changeSettings({ [`${option}_limit`]: value }) }} />
        </Space>)}
        <Select<HotRankingPeriod> aria-label="首页默认榜" placeholder="首页默认榜" value={current.default_period ?? undefined} disabled={!canManage || busy || !current.week_enabled || !current.month_enabled}
          options={periods.map(value => ({ value, label: `默认${labels[value]}` }))} onChange={value => changeSettings({ default_period: value })} />
        {canManage && <>
          <Button disabled={!draft || busy} onClick={() => void run(async () => { if (draft) setDraftPreview(await api.previewDraft(school, { period, at: iso(at), settings: draft })) })}>预览配置</Button>
          <Button type="primary" disabled={!draft || busy} onClick={() => void run(async () => {
            if (!draft) return
            await api.saveSettings(school, draft)
            setDraft(undefined)
            setDraftPreview(undefined)
            await refresh()
          })}>发布配置</Button>
          <Button disabled={!draft || busy} onClick={() => void run(async () => {
            const latest = await settings.refetch({ throwOnError: true })
            if (latest.data) setDraft(previous => previous && { ...previous, revision: latest.data.revision })
          })}>加载最新版本</Button>
        </>}
      </Space>}
      <Space wrap>
        <Select<HotRankingPeriod> aria-label="榜单周期" value={period} options={periods.map(value => ({ value, label: labels[value] }))}
          onChange={value => { setPeriod(value); setPage(1); setDraftPreview(undefined) }} />
        <label>预览时间 <Input type="datetime-local" value={at} onChange={event => { setAt(event.target.value); setDraftPreview(undefined) }} /></label>
        <Button onClick={() => void preview.refetch()}>刷新榜单</Button>
      </Space>
      {draftPreview && <Tag color="blue">未发布配置预览</Tag>}
      <Preview value={draftPreview ?? preview.data} />
      <Space wrap>
        <Select<HotRankingStatus> aria-label="推荐状态" allowClear placeholder="全部状态" value={status}
          options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))} onChange={value => { setStatus(value); setPage(1) }} />
        {canManage && <Button onClick={() => setEditing(null)}>推荐帖子</Button>}
      </Space>
      <Table<HotRankingRecommendation> rowKey="id" dataSource={recommendations.data?.items ?? []} loading={recommendations.isFetching} pagination={false} scroll={{ x: 950 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无推荐记录" /> }} columns={[
          { title: '帖子 ID', dataIndex: 'post_id' }, { title: '顺序', dataIndex: 'priority' },
          { title: '状态', render: (_, item) => <>{statusLabels[item.status]}{item.termination === 'post_unavailable' && ' · 帖子失去公开资格'}</> },
          { title: '生效时间', render: (_, item) => `${showDate(item.starts_at)} 至 ${showDate(item.ends_at)}` },
          { title: '推荐理由', dataIndex: 'reason' },
          { title: '操作', fixed: 'right', width: 155, render: (_, item) => canManage && editable(item) && <Space>
            <Button type="link" disabled={busy} onClick={() => setEditing(item)}>编辑</Button>
            <Button type="link" danger disabled={busy} onClick={() => Modal.confirm({ title: '撤下这条推荐？', okText: '撤下', cancelText: '取消',
              onOk: () => run(async () => { await api.withdraw(school, item.id, item.revision); await refresh() }) })}>撤下</Button>
          </Space> },
        ]} />
      <Space><Button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button><span>第 {page} 页</span>
        <Button disabled={!recommendations.data?.page?.has_more} onClick={() => setPage(page + 1)}>下一页</Button></Space>
    </Space>
    {editing !== undefined && <RecommendationEditor school={school} period={editing?.period ?? period} item={editing ?? undefined} onSave={refresh}
      onReload={async () => (await recommendations.refetch({ throwOnError: true })).data?.items.find(item => item.id === editing?.id)}
      onClose={() => setEditing(undefined)} />}
  </section>
}
