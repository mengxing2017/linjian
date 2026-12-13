import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Select, Space, Upload } from 'antd'
import { notifySuccess } from './notify'
import { useOperationScope } from './use-operation-scope'
export interface Picture { id: string; url?: string; width?: number; height?: number; size_bytes?: number; mime_type?: string }
interface ImagePickerProps {
  /** Upload success already guarantees server preparation; library selection still prepares. */
  uploadPrepared?: boolean
  disabled?: boolean
  renderPreview?: (picture: Picture) => ReactNode
  pictureProblem?: (picture: Picture) => string | undefined
  accept?: string; hint?: string; validateFile?: (file: File) => Promise<void>; prepare?: (id: string) => Promise<void>
  scope: string; label: string; value: string | null; onChange: (id: string | null) => void
  onBusyChange?: (busy: boolean) => void
  load: (page: number) => Promise<{ items: Picture[]; page?: { has_more: boolean } }>
  upload: (file: File) => Promise<Picture>; source: (id: string) => string
}
export function ImagePicker(props: ImagePickerProps) {
  return <ScopedImagePicker key={props.scope} {...props} />
}
function ScopedImagePicker({ uploadPrepared = false, disabled = false, scope, label, value, onChange, onBusyChange, load, upload, source, pictureProblem, renderPreview, accept = 'image/png,image/jpeg,image/gif,image/webp', hint = 'PNG / JPEG / GIF / WebP，最大 5 MiB。上传后保存表单生效。', validateFile, prepare }: ImagePickerProps) {
  const [page, setPage] = useState(1), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [retry, setRetry] = useState<File>()
  const [pendingPreparation, setPendingPreparation] = useState<Picture>()
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  const busyCallback = useRef(onBusyChange)
  busyCallback.current = onBusyChange
  useEffect(() => () => {
    if (pending.current) {
      pending.current = false
      busyCallback.current?.(false)
    }
  }, [])
  const capture = useOperationScope(scope)
  const q = useQuery({ queryKey: ['linjian', 'image-picker', scope, page, accept], queryFn: () => load(page) })
  const [pictures, setPictures] = useState<Record<string, Picture>>({})
  useEffect(() => {
    if (q.data) setPictures(previous => ({ ...previous, ...Object.fromEntries(q.data.items.map(picture => [picture.id, picture])) }))
  }, [q.data])
  const loaded = q.data !== undefined
  const hasPrev = page > 1
  const hasNext = q.data?.page?.has_more === true
  const hasPages = loaded && (hasPrev || hasNext)
  async function send(file: File) {
    if (disabled || pending.current) return
    const active = capture()
    pending.current = true; setBusy(true); onBusyChange?.(true); setError('')
    let validated = false
    let uploaded: Picture | undefined
    setPendingPreparation(undefined); setUncertain(false)
    try {
      await validateFile?.(file)
      validated = true
      if (!active()) return
      const picture = await upload(file)
      if (!active()) return
      uploaded = picture
      if (!uploadPrepared) await prepare?.(picture.id)
      if (!active()) return
      setPictures(previous => ({ ...previous, [picture.id]: picture }))
      onChange(picture.id); setRetry(undefined)
      notifySuccess(`${label}已上传，保存表单后生效`)
      try {
        await q.refetch({ throwOnError: true })
      } catch {
        if (active()) setError('图片已上传，素材列表刷新失败，请重新加载素材列表')
      }
    } catch (e) {
      if (active()) {
        const indeterminate = e !== null && typeof e === 'object' && 'code' in e && (e.code === 'timeout' || e.code === 'network_error')
        setUncertain(indeterminate && !uploaded)
        setPendingPreparation(uploaded)
        setRetry(validated && !uploaded && !indeterminate ? file : undefined)
        const message = e instanceof Error ? e.message : '上传失败'
        setError(uploaded ? `图片已上传，校验未完成：${message}。请重试校验` : indeterminate ? `上传结果未确认：${message}。请先刷新素材列表核对` : message)
      }
    }
    finally { if (active()) { pending.current = false; setBusy(false); onBusyChange?.(false) } }
  }
  async function retryPreparation() {
    if (disabled || !pendingPreparation || pending.current) return
    const active = capture()
    const picture = pendingPreparation
    pending.current = true; setBusy(true); onBusyChange?.(true); setError('')
    try {
      await prepare?.(picture.id)
      if (active()) {
        setPictures(previous => ({ ...previous, [picture.id]: picture }))
        onChange(picture.id); setPendingPreparation(undefined)
        notifySuccess(`${label}已上传，保存表单后生效`)
      }
    } catch (failure) {
      if (active()) setError(`图片已上传，校验未完成：${failure instanceof Error ? failure.message : '校验失败'}。请重试校验`)
    } finally {
      if (active()) { pending.current = false; setBusy(false); onBusyChange?.(false) }
    }
  }
  async function choose(id: string | null) {
    if (disabled || pending.current) return
    setPendingPreparation(undefined); setUncertain(false); setRetry(undefined)
    const picture = q.data?.items.find(picture => picture.id === id)
    const problem = id && pictureProblem ? picture ? pictureProblem(picture) : '素材信息不足，请重新选择' : undefined
    if (problem) { setError(problem); return }
    if (!id || !prepare) { onChange(id); return }
    const active = capture()
    pending.current = true; setBusy(true); onBusyChange?.(true); setError('')
    try {
      await prepare(id)
      if (active()) onChange(id)
    } catch (failure) {
      if (active()) setError(failure instanceof Error ? failure.message : '图片准备失败')
    } finally {
      if (active()) { pending.current = false; setBusy(false); onBusyChange?.(false) }
    }
  }
  return <Space orientation="vertical" className="full-width">
    <Select aria-label={label} allowClear value={value ?? undefined} disabled={disabled || busy} placeholder="选择图片或上传本地文件"
      style={{ width: '100%' }} popupMatchSelectWidth={false} styles={{ popup: { root: { minWidth: 280 } } }}
      options={q.data?.items.map(v => ({ value: v.id, disabled: Boolean(pictureProblem?.(v)), label: <Space><img src={v.url ?? source(v.id)} alt="素材缩略图" width={36} height={28} /><span>{v.id.slice(0, 8)} · {v.width}×{v.height}{v.size_bytes ? ` · ${Math.ceil(v.size_bytes / 1024)} KiB` : ''}{pictureProblem?.(v) ? ` · ${pictureProblem(v)}` : ''}</span></Space> }))}
      onChange={id => void choose(id ?? null)} />
    {hasPages && (
      <Space wrap>
        {hasPrev && (
          <Button
            aria-label={`上一页 ${label}`}
            disabled={disabled || busy || q.isFetching}
            onClick={() => setPage(page - 1)}
          >
            上一页
          </Button>
        )}
        <span>第 {page} 页</span>
        {hasNext && (
          <Button
            aria-label={`下一页 ${label}`}
            disabled={disabled || busy || q.isFetching}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </Button>
        )}
      </Space>
    )}
    <Upload accept={accept} showUploadList={false} disabled={disabled || busy} beforeUpload={file => { void send(file); return false }}><Button loading={busy} disabled={disabled}>上传{label}</Button></Upload>
    <span>{hint}</span>
    {pendingPreparation && <Button disabled={disabled || busy} onClick={() => void retryPreparation()}>重试校验</Button>}
    {uncertain && <Button disabled={disabled || busy || q.isFetching} onClick={() => void q.refetch()}>刷新素材列表核对</Button>}
    {retry && <Button disabled={disabled || busy} onClick={() => void send(retry)}>重试上传</Button>}
    {error.includes('素材列表刷新失败') && <Button disabled={disabled || q.isFetching} onClick={() => { setError(''); void q.refetch() }}>重新加载素材列表</Button>}
    {value && (renderPreview ? renderPreview({ ...pictures[value], id: value, url: source(value) }) : <img alt={label} src={source(value)} style={{ maxWidth: 220, maxHeight: 180 }} />)}
    {(error || q.error) && <Alert type="error" title={error || q.error?.message} />}
  </Space>
}
