import { EmojiTextarea } from '../../../shared/emoji/emoji-textarea'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Form, Input, Modal, Select, Space, Upload } from 'antd'
import { workspace, browserClient, createHomeMenuClient, normalizePostContent, postFieldError, postImageAssetIds, type PostContentInput } from './api'
import { ReviewImage } from './review-image'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import './post-editor-gallery.css'

type EditorContent = Omit<PostContentInput, 'image_asset_ids'> & { images: string[] }
const homeMenu = createHomeMenuClient(browserClient)

function ContentForm({
  school,
  id,
  initial,
  close,
  saved,
  reload,
  blocked,
  onDirtyChange,
  footer,
  requestClose,
  onBlockingChange,
}: {
  school: string
  id?: string
  initial: EditorContent
  close: () => void
  saved: () => Promise<void>
  reload?: () => void
  blocked: boolean
  onDirtyChange?: (dirty: boolean) => void
  footer: HTMLElement | null
  requestClose: () => void
  onBlockingChange: (blocked: boolean) => void
}) {
  const formId = useId()
  const [form] = Form.useForm<EditorContent>()
  const tags = useQuery({
    queryKey: ['linjian', 'post-editor-tags', school],
    queryFn: ({ signal }) => homeMenu.public(school, signal),
    retry: false,
  })
  const [titleExpanded, setTitleExpanded] = useState(!!initial.title)
  const images = Form.useWatch('images', form) ?? initial.images
  const capture = useOperationScope(`${school}:${id ?? 'new'}`)
  const uploadPending = useRef(false)
  const pending = useRef(false)
  const [written, setWritten] = useState(false)
  const [imageError, setImageError] = useState('')
  const galleryRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState(''),
    [conflict, setConflict] = useState(false)
  useEffect(() => { onBlockingChange(busy || uploading) }, [busy, uploading, onBlockingChange])
  const imageLocked = blocked || busy || uploading || conflict || written
  function updateImages(next: string[]) {
    form.setFieldValue('images', next)
    onDirtyChange?.(true)
  }
  function removeImage(index: number) {
    const next = images.filter((_, position) => position !== index)
    updateImages(next)
    requestAnimationFrame(() => {
      const root = galleryRef.current
      const target = root?.querySelectorAll<HTMLButtonElement>('[data-gallery-remove]')[Math.min(index, next.length - 1)]
      ;(target ?? root?.querySelector<HTMLButtonElement>('[data-gallery-upload]'))?.focus()
    })
  }
  async function finish() {
    const active = capture()
    if (await refreshAfterWrite(saved, () => { if (active()) setError('帖子已保存，列表刷新失败，请重试刷新') }) && active()) close()
  }
  async function retryRefresh() {
    if (pending.current) return
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try { await finish() }
    finally { pending.current = false; if (active()) setBusy(false) }
  }
  async function submit(values: EditorContent) {
    if (pending.current || written || blocked || conflict || uploading) return
    const active = capture()
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const input = {

        ...normalizePostContent(values),
        image_asset_ids: postImageAssetIds(school, form.getFieldValue('images') ?? []),
        tags: values.tags ?? [],
        ...(id ? { revision: initial.revision } : {}),
      }
      if (id)
        await workspace.postManagement.update(school, id, { ...input, revision: initial.revision! })
      else await workspace.postManagement.create(school, input)
      if (!active()) return
      setWritten(true)
      notifySuccess(id ? '帖子已保存' : '帖子已创建')
      onDirtyChange?.(false)
      await finish()
    } catch (e) {
      if (!active()) return
      setError((e as Error).message)
      if (e && typeof e === 'object' && 'status' in e && e.status === 409) setConflict(true)
    } finally {
      pending.current = false
      if (active()) setBusy(false)
    }
  }
  return (
    <Form
      id={formId}
      disabled={blocked || busy || uploading}
      form={form}
      layout="vertical"
      initialValues={initial}
      onValuesChange={() => onDirtyChange?.(true)}
      onFinish={(values) => void submit(values)}
    >
      <Form.Item name="title" label="标题（选填）" hidden={!titleExpanded} rules={[{ validator: (_, value = '') => { const error = postFieldError('title', value); return error ? Promise.reject(new Error(error)) : Promise.resolve() } }]}>
        <Input />
      </Form.Item>
      <Form.Item
        name="content"
        label="正文"
        required
        rules={[{ validator: (_, value = '') => { const error = postFieldError('content', value); return error ? Promise.reject(new Error(error)) : Promise.resolve() } }]}
      >
        <EmojiTextarea school={school} limit={20000} disabled={blocked || busy || uploading} rows={8} placeholder="分享此刻的想法，或说说你想问的事……" />
      </Form.Item>
      <Space>
        <Button htmlType="button" onClick={() => setTitleExpanded(!titleExpanded)}>{titleExpanded ? '收起标题' : '添加标题（选填）'}</Button>
        <Button htmlType="button" onClick={() => { form.setFieldValue('title', ''); setTitleExpanded(false); onDirtyChange?.(true) }}>移除标题</Button>
      </Space>
      <Form.Item
        name="tags"
        label="标签名称"
        rules={[
          {
            validator: (_, v: string[] = []) =>
              v.length <= 10 && v.every((t) => t.trim().length > 0 && Array.from(t).length <= 50)
                ? Promise.resolve()
                : Promise.reject(new Error('最多 10 个标签，每个不超过 50 字')),
          },
        ]}
      >
        <Select mode="tags" tokenSeparators={[',', '，']} loading={tags.isFetching}
          options={tags.data?.tags.map(tag => ({ value: tag.name, label: tag.name }))} />
      </Form.Item>
      {tags.isError && <Alert type="warning" title="标签列表加载失败，仍可手动输入标签" action={<Button onClick={() => void tags.refetch()}>重试</Button>} />}
      <Form.Item name="images" hidden>
        <Input />
      </Form.Item>
      <section className="post-gallery" aria-label="帖子图片" ref={galleryRef}>
        <div className="post-gallery-heading"><strong>图片（选填）</strong><span>{images.length} / 9</span></div>
        <p className="post-gallery-hint">第一张为主图，可调整主图或移除图片。{id && '图片变更将按当前审核模式重新审核正文。'}</p>
        <div className="post-gallery-grid">
          {images.map((source, i) => (
            <div className="post-gallery-card" key={source}>
              <ReviewImage school={school} source={source} index={i} editor />
              {i === 0 && <span className="post-gallery-cover">主图</span>}
              <div className="post-gallery-actions">
              <Button
                type="link" size="small" aria-label={i === 0 ? '当前主图' : `将图片 ${i + 1} 设为主图`}
                disabled={imageLocked || i === 0}
                onClick={() => updateImages([source, ...images.filter((_, j) => j !== i)])}
              >
                {i === 0 ? '当前主图' : '设为主图'}
              </Button>
              <Button
                type="link" size="small" danger data-gallery-remove aria-label={`移除图片 ${i + 1}`}
                disabled={imageLocked}
                onClick={() => removeImage(i)}
              >
                移除
              </Button>
              </div>
            </div>
          ))}
      {images.length < 9 && (
      <Upload
        accept="image/png,image/jpeg,image/gif,image/webp"
        showUploadList={false}
        disabled={imageLocked}
        beforeUpload={(file) => {
          if (uploadPending.current || imageLocked || images.length >= 9) return false
          if (!file.size || file.size > 5 * 1024 * 1024) {
            setImageError('图片须为非空文件且不能超过 5 MiB')
            return false
          }
          const active = capture()
          uploadPending.current = true
          setUploading(true)
          setImageError('')
          void workspace
            .upload(school, file)
            .then((result) => {
              if (!active()) return
              updateImages([...(form.getFieldValue('images') ?? []), result.url])
              notifySuccess('图片已上传，提交帖子后生效')
            })
            .catch((e: Error) => { if (active()) setImageError(e.message) })
            .finally(() => { if (active()) { uploadPending.current = false; setUploading(false) } })
          return false
        }}
      >
        <Button className="post-gallery-upload" data-gallery-upload loading={uploading} disabled={imageLocked} aria-label="上传图片"><span className="post-gallery-plus">＋</span>上传图片</Button>
      </Upload>
      )}
        </div>
        {images.length >= 9 && <p className="post-gallery-hint">已达到 9 张图片上限。</p>}
        <p className="post-gallery-hint">支持 PNG、JPEG、GIF、WebP，单张最大 5 MiB。上传后转为不超过 1 MiB 的静态 JPEG；动图转为静态，透明背景转为白色。</p>
        {imageError && <Alert type="error" title={imageError} />}
      </section>
      <div>
        {error && <Alert type={written ? 'warning' : 'error'} title={error} />}
        {written && <Button loading={busy} onClick={() => void retryRefresh()}>重试刷新</Button>}
        {conflict && (
          <Alert
            type="warning"
            title="帖子已被修改，草稿已保留。请核对最新详情后重新加载编辑。"
            action={<Button onClick={reload}>重新加载编辑（替换草稿）</Button>}
          />
        )}
        {footer && createPortal(<div className="drawer-actions"><Button disabled={busy || uploading} onClick={requestClose}>取消</Button><Button type="primary" htmlType="submit" form={formId} loading={busy} disabled={blocked || conflict || uploading || written}>保存</Button></div>, footer)}
      </div>
    </Form>
  )
}
export function PostEditor({
  school,
  id,
  close,
  saved,
  context,
}: {
  school: string
  id?: string
  close: () => void
  saved: () => Promise<void>
  context?: string
}) {
  const [dirty, setDirty] = useState(false)
  const [blocking, setBlocking] = useState(false)
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const q = useQuery({
    queryKey: ['linjian', 'post-edit', school, id],
    queryFn: ({ signal }) => workspace.postManagement.detail(school, id!, signal),
    enabled: !!id,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  function closeDrawer() {
    if (blocking) return
    if (!dirty) {
      close()
      return
    }
    Modal.confirm({
      title: '有未保存的修改',
      content: '关闭后当前帖子的未保存内容将丢失。',
      okText: '放弃修改',
      cancelText: '继续编辑',
      okButtonProps: { danger: true },
      onOk: close,
    })
  }
  return (
    <Drawer open title={id ? '编辑帖子' : '添加帖子'} size="large" onClose={closeDrawer} closable={!blocking} mask={{ closable: !blocking }} keyboard={!blocking} footer={<div ref={setFooter} />}>
      <p>
        {q.data
          ? `学校：${q.data.school_name}；发布人：${q.data.author_nickname}；正文变更将按当前审核模式重新审核。`
          : context}
      </p>
      {q.error && (
        <>
          <Alert type="error" title={q.error.message} />
          <Button onClick={() => void q.refetch()}>重新加载</Button>
        </>
      )}
      {id && q.isFetching && <p>正在加载…</p>}
      {(!id || q.data) && (
        <ContentForm
          blocked={!!id && (q.isFetching || !!q.error)}
          key={`${school}:${id ?? 'new'}:${q.data?.revision ?? 'new'}`}
          school={school}
          id={id}
          initial={
            q.data
              ? {
                  title: q.data.title,
                  content: q.data.content,
                  images: q.data.images,
                  tags: q.data.tags,
                  revision: q.data.revision,
                }
              : { title: '', content: '', images: [], tags: [] }
          }
          close={close}
          saved={saved}
          reload={() => void q.refetch()}
          onDirtyChange={setDirty}
          footer={footer}
          requestClose={closeDrawer}
          onBlockingChange={setBlocking}
        />
      )}
    </Drawer>
  )
}
