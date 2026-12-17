import { RequiredLabel } from '../../../shared/required-label'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, InputNumber, Select, Space, Switch } from 'antd'
import { LocalDateTimePicker } from '../../../shared/date-picker'
import { parseDate } from '../../../shared/format-date'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useDialogs } from '../../../shared/use-dialogs'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { operationsApi as api, type BannerAction, type OperationInput, type OperationResource } from './api'
import { BannerArtworkPreview } from './banner-artwork-preview'
import { bannerLocalTime, isBannerConflict } from './home-banner-state'
import { MediaPicker } from './media-picker'

function initialInput(item?: OperationResource): OperationInput {
  return {
    revision: item?.revision ?? 0, title: item?.title ?? '', content: item?.content ?? '',
    image_ref: item?.image_ref ?? { kind: 'asset', id: '' }, action: item?.action ?? { kind: 'none' },
    active: item?.active ?? true, sort_order: item?.sort_order ?? 0, starts_at: item?.starts_at ?? null,
    ends_at: item?.ends_at ?? null, popup_strategy: item?.popup_strategy ?? 'daily', popup_interval_days: item?.popup_interval_days ?? 1,
  }
}

export function HomeBannerEditor({ school, scopeName, item, readOnly, close, refresh }: {
  school?: string; scopeName: string; item?: OperationResource; readOnly: boolean; close: () => void; refresh: () => Promise<void>
}) {
  const [baseline, setBaseline] = useState(() => initialInput(item))
  const [form, setForm] = useState(baseline)
  const [search, setSearch] = useState('')
  const [selectedPost, setSelectedPost] = useState<{ value: string; label: string }>()
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [written, setWritten] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState('')
  const [previewArea, setPreviewArea] = useState<HTMLDivElement | null>(null)
  const titleId = useId()
  const [trigger] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const pending = useRef(false)
  const confirming = useRef(false)
  const capture = useOperationScope(`${school}:${item?.id ?? 'new'}:${readOnly}`)
  const { confirm, contextHolder } = useDialogs()
  const markDirty = useUnsavedChanges()
  const dirty = !readOnly && !written && JSON.stringify(baseline) !== JSON.stringify(form)
  const context = item ? 'operation.banner.update' : 'operation.banner.create'
  const target = form.action.kind === 'none' ? 'none' : form.action.page
  const postId = form.action.kind === 'internal_page' && form.action.page === 'post' ? form.action.object_id : null
  const posts = useQuery({ queryKey: ['linjian', 'operations-posts', school, context, search],
    queryFn: ({ signal }) => api.postOptions(school!, context, search, signal), enabled: !!school && !readOnly && target === 'post' })
  const postOptions = posts.data?.items.map(post => ({ value: post.id, label: post.display_label })) ?? []
  if (postId && !postOptions.some(option => option.value === postId)) {
    postOptions.unshift(selectedPost?.value === postId ? selectedPost : { value: postId, label: postId })
  }

  useEffect(() => {
    markDirty(dirty)
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => { markDirty(false); window.removeEventListener('beforeunload', warn) }
  }, [dirty, markDirty])

  function change(patch: Partial<OperationInput>) {
    setForm(previous => ({ ...previous, ...patch }))
    if (!conflict) setError('')
  }

  function changeTarget(value: 'none' | 'feed' | 'post') {
    if (value === 'feed') return
    const action: BannerAction = value === 'none' ? { kind: 'none' }
      : { kind: 'internal_page', page: 'post', object_id: null }
    setSearch('')
    setSelectedPost(undefined)
    change({ action })
  }

  function finish() {
    close()
    if (trigger) window.requestAnimationFrame(() => { if (trigger.isConnected) trigger.focus() })
  }

  async function requestClose() {
    if (pending.current || confirming.current) return
    if (!dirty && !uploading) { finish(); return }
    const active = capture()
    confirming.current = true
    try {
      if (await confirm('放弃未保存的广告修改？') && active() && !pending.current) finish()
    } finally { confirming.current = false }
  }

  async function refreshWritten(active: () => boolean) {
    const refreshed = await refreshAfterWrite(refresh, () => {
      if (active()) setError('广告已保存，列表刷新失败，请重试读取。')
    })
    if (refreshed && active()) finish()
  }

  async function save() {
    if (readOnly || pending.current || confirming.current || written || conflict || uploading) return
    if (!form.title.trim()) { setError('请填写广告标题'); return }
    if (!form.image_ref.id) { setError('请选择横幅图片'); return }
    if (target === 'feed') { setError('原小程序首页入口已停用，请重新选择详情去向'); return }
    const start = parseDate(form.starts_at), end = parseDate(form.ends_at)
    if (start && end && end <= start) {
      setError('结束展示时间必须晚于开始'); return
    }
    if (target === 'post' && !postId) { setError('请选择目标帖子'); return }
    const active = capture()
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await api.save(school, 'home-banners', form, item?.id)
      if (!active()) return
      setWritten(true)
      notifySuccess(item ? '广告已保存' : '广告已创建')
      await refreshWritten(active)
    } catch (failure) {
      if (!active()) return
      const changed = isBannerConflict(failure)
      setConflict(changed)
      setError(changed ? '广告已变更。请重新加载并核对后再保存。' : failure instanceof Error ? failure.message : '保存失败')
    } finally {
      pending.current = false
      if (active()) setBusy(false)
    }
  }

  async function retryRead() {
    if (pending.current || confirming.current) return
    const active = capture()
    pending.current = true
    setBusy(true)
    setError('')
    try { await refreshWritten(active) }
    finally {
      pending.current = false
      if (active()) setBusy(false)
    }
  }

  async function reloadConflict() {
    if (!item || readOnly || pending.current || confirming.current) return
    const active = capture()
    confirming.current = true
    try {
      if (!await confirm('放弃当前修改并重新加载广告？') || !active()) return
      pending.current = true
      setBusy(true)
      try {
        const latest = await api.get(school, 'home-banners', item.id)
        if (!active()) return
        const updated = initialInput(latest)
        setBaseline(updated)
        setForm(updated)
        setSearch('')
        setSelectedPost(undefined)
        setConflict(false)
        setError('')
      } catch (failure) {
        if (active()) setError(failure instanceof Error ? failure.message : '重新加载广告失败')
      } finally {
        pending.current = false
        if (active()) setBusy(false)
      }
    } finally { confirming.current = false }
  }

  const locked = readOnly || busy || written || conflict
  const title = item ? readOnly ? '查看广告' : '编辑广告' : '新建广告'
  return <Drawer open title={<span id={titleId}>{title}</span>} aria-labelledby={titleId} size={820} rootClassName="home-banner-drawer"
    onClose={() => void requestClose()} footer={<div className="home-banner-footer">
      {error && <Alert type={written ? 'warning' : 'error'} title={error} />}
      <Space wrap>
        <Button disabled={busy} onClick={() => void requestClose()}>{readOnly || written ? '关闭' : '取消'}</Button>
        {written && <Button type="primary" loading={busy} onClick={() => void retryRead()}>重试读取</Button>}
        {conflict && item && <Button loading={busy} disabled={uploading} onClick={() => void reloadConflict()}>重新加载广告</Button>}
        {!readOnly && !written && <Button type="primary" loading={busy && !conflict} disabled={uploading || conflict} onClick={() => void save()}>保存广告</Button>}
      </Space>
    </div>}>
    {contextHolder}
    <p className="home-banner-editor-scope">配置范围：{scopeName}{readOnly ? ' · 只读' : ''}</p>
    <div className="home-banner-edit-layout">
      <fieldset className="home-banner-editor-fields" disabled={locked}>
        <section>
          <h3>广告内容</h3>
          <label><RequiredLabel required={!readOnly}>广告标题</RequiredLabel><Input aria-required={!readOnly} aria-label="广告标题" maxLength={100} value={form.title} onChange={event => change({ title: event.target.value })} /></label>
          <label>展示说明（选填）<Input.TextArea value={form.content} maxLength={20000} rows={2} onChange={event => change({ content: event.target.value })} /></label>
          {!readOnly && <MediaPicker school={school} context={context} label="横幅图片" required disabled={locked}
            hint="推荐 1500×500 px（3:1）、不超过 500 KiB。上传最大 5 MiB，实际以上传服务限制为准。"
            value={form.image_ref.id || null} onBusyChange={setUploading} onChange={id => change({ image_ref: { kind: 'asset', id: id ?? '' } })}
            renderPreview={picture => previewArea && createPortal(<BannerArtworkPreview picture={picture} title={form.title} details={target === 'post'} compact />, previewArea)} />}
        </section>
        <section>
          <h3>详情入口</h3><small>有帖子入口时点击横幅进入帖子；无详情入口时查看大图。</small>
          <label><RequiredLabel required={!readOnly && target === 'feed'}>详情去向</RequiredLabel><Select aria-required={!readOnly && target === 'feed'} aria-label="详情去向" disabled={locked} value={target} options={[
            { value: 'none', label: '无详情入口' }, ...(target === 'feed' ? [{ value: 'feed', label: '原小程序首页入口（已停用）', disabled: true }] : []),
            ...(school ? [{ value: 'post', label: '本校帖子' }] : []),
          ]} onChange={changeTarget} /></label>
          {target === 'feed' && <Alert type="warning" title="原小程序首页入口已停用，请重新选择详情去向" />}
          {target === 'post' && <label><RequiredLabel required={!readOnly}>目标帖子</RequiredLabel><Select aria-required={!readOnly} aria-label="目标帖子" disabled={locked} showSearch={{ filterOption: false, onSearch: setSearch }}
            placeholder="搜索本校已审核帖子" value={postId ?? undefined} loading={posts.isFetching} options={postOptions}
            onChange={(object_id, option) => {
              setSelectedPost(Array.isArray(option) ? undefined : option)
              change({ action: { kind: 'internal_page', page: 'post', object_id } })
            }} /></label>}
          {!readOnly && target === 'post' && posts.error && <Alert type="error" title="目标帖子读取失败"
            action={<Button disabled={locked} onClick={() => void posts.refetch()}>重试读取</Button>} />}
        </section>
        <section>
          <h3>展示设置</h3>
          <label className="home-banner-switch"><Switch aria-label="启用广告" checked={form.active} disabled={locked} onChange={active => change({ active })} />启用广告</label>
          <div className="home-banner-edit-times">
            <label>开始时间（本地）<LocalDateTimePicker aria-label="开始时间（本地）" disabled={locked} value={bannerLocalTime(form.starts_at)} onChange={value => change({ starts_at: value ? new Date(value).toISOString() : null })} /></label>
            <label>结束时间（本地）<LocalDateTimePicker aria-label="结束时间（本地）" disabled={locked} value={bannerLocalTime(form.ends_at)} onChange={value => change({ ends_at: value ? new Date(value).toISOString() : null })} /></label>
          </div>
          <small>留空表示该端不限时；结束时间不包含该时刻。</small>
          <label>展示顺序（值大优先）<InputNumber aria-label="展示顺序（值大优先）" disabled={locked} precision={0} value={form.sort_order} onChange={value => change({ sort_order: Number(value) })} /></label>
        </section>
      </fieldset>
      <aside className="home-banner-preview" aria-label="小程序横幅预览">
        <h3>小程序横幅预览</h3>
        <div ref={setPreviewArea} className="home-banner-preview-frame">
          {readOnly && item?.image_url
            ? <BannerArtworkPreview picture={{ id: form.image_ref.id, url: item.image_url }} title={form.title} details={target === 'post'} compact />
            : (!form.image_ref.id || readOnly) && <div className="home-banner-preview-empty">{item ? '暂无可预览横幅' : '待选横幅图片'}</div>}
        </div>
        <small>3:1 容器内等比完整显示，不裁字。预览不会保存配置或计入统计。</small>
      </aside>
    </div>
  </Drawer>
}
