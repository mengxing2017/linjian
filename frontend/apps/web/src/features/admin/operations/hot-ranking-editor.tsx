import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, InputNumber, Modal, Select, Space } from 'antd'
import { useEffect, useId, useRef, useState } from 'react'
import { notifySuccess } from '../../../shared/notify'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { hotRankingApi, type HotRankingCandidate, type HotRankingPeriod, type HotRankingRecommendation, type HotRankingRecommendationInput } from './api'
import { HotRankingPreviewDrawer } from './hot-ranking-preview'
import { editableRecommendation, errorMessage, fromBeijingInput, hotRankingKey, isVersionConflict, periodOptions, toBeijingInput } from './hot-ranking-shared'

type RecommendationFields = { start: string; end: string; priority: number | null; reason: string }

function fields(item?: HotRankingRecommendation): RecommendationFields {
  return {
    start: item ? toBeijingInput(item.starts_at) : '',
    end: item ? toBeijingInput(item.ends_at) : '',
    priority: item?.priority ?? 1,
    reason: item?.reason ?? '',
  }
}

export function RecommendationEditor({ school, period, item, onSaved, onClose }: {
  school: string
  period: HotRankingPeriod
  item?: HotRankingRecommendation
  onSaved: () => void
  onClose: () => void
}) {
  const postFieldId = useId()
  const priorityFieldId = useId()
  const [open, setOpen] = useState(true)
  const setUnsaved = useUnsavedChanges()
  const [baseline, setBaseline] = useState(item)
  const [form, setForm] = useState(() => fields(item))
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selected, setSelected] = useState<HotRankingCandidate>()
  const [preview, setPreview] = useState<HotRankingRecommendationInput>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [conflict, setConflict] = useState(false)
  const [terminal, setTerminal] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const pending = useRef(false)
  const dirty = Boolean(selected) || JSON.stringify(form) !== JSON.stringify(fields(baseline))
  const keyword = search.trim()
  const searchReady = Boolean(keyword) && keyword === debouncedSearch
  const candidates = useQuery({
    queryKey: [...hotRankingKey(school), 'candidates', keyword],
    enabled: open && !item && searchReady,
    queryFn: ({ signal }) => hotRankingApi.candidates(school, keyword, signal),
    retry: false,
  })
  const candidateList = searchReady ? candidates.data?.items ?? [] : []
  const searching = Boolean(keyword) && (!searchReady || candidates.isFetching)
  const searchFailed = searchReady && candidates.isError
  const disabled = busy || terminal || conflict

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(keyword), 250)
    return () => window.clearTimeout(timer)
  }, [keyword])

  useEffect(() => {
    setUnsaved(dirty)
    return () => setUnsaved(false)
  }, [dirty, setUnsaved])

  function close() {
    if (pending.current) return
    if (dirty) setConfirmClose(true)
    else setOpen(false)
  }

  function payload(): HotRankingRecommendationInput | undefined {
    const postId = item?.post_id ?? selected?.id
    const initial = fields(baseline)
    const startsAt = baseline && form.start === initial.start ? baseline.starts_at : fromBeijingInput(form.start)
    const endsAt = baseline && form.end === initial.end ? baseline.ends_at : fromBeijingInput(form.end)
    const priority = form.priority
    if (!postId || !endsAt || (form.start && !startsAt) || !form.reason.trim() || priority === null || !Number.isInteger(priority) || priority < 1 || priority > 9999) {
      setFailure('请选择帖子，并填写结束时间、推荐顺序和理由。')
      return
    }
    const now = Date.now()
    const start = startsAt ? Date.parse(startsAt) : now
    const end = Date.parse(endsAt)
    const maxDays = period === 'week' ? 7 : 30
    if (end <= now || end <= start || end - start > maxDays * 86_400_000) {
      setFailure(`请设置有效的推荐时段，当前周期最长 ${maxDays} 天。`)
      return
    }
    return { period, post_id: postId, starts_at: startsAt, ends_at: endsAt, priority, reason: form.reason.trim(), revision: baseline?.revision }
  }

  async function submit(simulate: boolean) {
    if (pending.current || disabled) return
    const input = payload()
    if (!input) return
    setFailure('')
    if (simulate) {
      setPreview(input)
      return
    }
    pending.current = true
    setBusy(true)
    try {
      await hotRankingApi.saveRecommendation(school, input, item?.id)
      onSaved()
      setOpen(false)
      notifySuccess('推荐已保存')
    } catch (error) {
      setConflict(Boolean(item) && isVersionConflict(error))
      setFailure(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function reload() {
    if (!item || pending.current) return
    pending.current = true
    setBusy(true)
    try {
      let page = 1
      for (;;) {
        const result = await hotRankingApi.recommendations(school, period, page)
        const latest = result.items.find(record => record.id === item.id)
        if (latest && editableRecommendation(latest)) {
          setBaseline(latest)
          setForm(fields(latest))
          setConflict(false)
          setFailure('')
          notifySuccess('已加载最新推荐，请核对后重新修改')
          break
        }
        if (latest || !result.page?.has_more) {
          setConflict(false)
          setTerminal(true)
          setFailure('这条推荐已不可编辑，请返回列表查看最新状态。')
          break
        }
        page += 1
      }
      onSaved()
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const title = item ? '编辑推荐' : '新增推荐'
  return <>
    <Drawer open={open} size="large" title={title} aria-label={title} onClose={close}
      afterOpenChange={visible => { if (!visible) onClose() }} closable={!busy} mask={{ closable: !busy }}
      footer={<Space className="hot-ranking-pagination">
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button disabled={disabled} onClick={() => void submit(true)}>预览效果</Button>
        <Button type="primary" loading={busy && !conflict} disabled={disabled || (Boolean(item) && !dirty)} onClick={() => void submit(false)}>保存推荐</Button>
      </Space>}>
      <div className="hot-ranking-stack">
        {failure && <Alert type="error" showIcon title={failure}
          action={conflict && <Button loading={busy} onClick={() => void reload()}>加载最新版本</Button>} />}
        <label className="hot-ranking-drawer-field">榜单周期<Input value={periodOptions.find(option => option.value === period)?.label} readOnly /></label>
        {item ? <label className="hot-ranking-drawer-field">推荐帖子 ID<Input value={item.post_id} readOnly /></label> : <>
          <div className="hot-ranking-drawer-field">
            <label htmlFor={postFieldId}><span className="hot-ranking-required-mark" aria-hidden="true">*</span>推荐帖子</label>
            <Select<{ value: string; label: string }>
              id={postFieldId} aria-required="true" placeholder="输入帖子标题或 ID 搜索" disabled={busy} labelInValue
              value={selected && { value: selected.id, label: selected.title || selected.id }}
              showSearch={{ searchValue: search, onSearch: value => setSearch(value.slice(0, 100)), filterOption: false }}
              loading={searching}
              notFoundContent={searching ? '正在搜索…' : searchFailed ? '搜索失败' : keyword ? '没有找到匹配的帖子' : '请输入帖子标题或 ID'}
              options={candidateList.map(candidate => ({ value: candidate.id, label: `${candidate.title || candidate.id}${candidate.eligible ? '' : '（当前不可公开推荐）'}`, disabled: !candidate.eligible }))}
              onChange={({ value }) => {
                setSelected(candidateList.find(candidate => candidate.id === value))
                setSearch('')
              }} />
          </div>
          {searchFailed && <Alert type="error" title={errorMessage(candidates.error)} action={<Button onClick={() => void candidates.refetch()}>重试</Button>} />}
        </>}
        <label className="hot-ranking-drawer-field">开始时间（北京时间）<Input type="datetime-local" value={form.start} disabled={disabled}
          onChange={event => setForm({ ...form, start: event.target.value })} />
          {!item && <small className="hot-ranking-secondary">留空时，保存后立即生效。</small>}</label>
        <label className="hot-ranking-drawer-field">
          <span><span className="hot-ranking-required-mark" aria-hidden="true">*</span>结束时间（北京时间）</span>
          <Input type="datetime-local" aria-required="true" value={form.end} disabled={disabled}
            onChange={event => setForm({ ...form, end: event.target.value })} />
        </label>
        <div className="hot-ranking-drawer-field">
          <label htmlFor={priorityFieldId}><span className="hot-ranking-required-mark" aria-hidden="true">*</span>推荐顺序（数字越小越靠前）</label>
          <InputNumber id={priorityFieldId} aria-required="true" min={1} max={9999} precision={0} value={form.priority} disabled={disabled}
            onChange={priority => setForm({ ...form, priority })} />
        </div>
        <label className="hot-ranking-drawer-field">
          <span><span className="hot-ranking-required-mark" aria-hidden="true">*</span>推荐理由</span>
          <Input.TextArea aria-required="true" maxLength={500} rows={3} value={form.reason} disabled={disabled}
            onChange={event => setForm({ ...form, reason: event.target.value })} />
        </label>
      </div>
    </Drawer>
    {preview && <HotRankingPreviewDrawer school={school} recommendation={{ input: preview, id: item?.id }} onClose={() => setPreview(undefined)} />}
    {confirmClose && <Modal open title="放弃未保存的修改？" okText="放弃修改" cancelText="继续编辑"
      onCancel={() => setConfirmClose(false)} onOk={() => { setConfirmClose(false); setOpen(false) }} />}
  </>
}
