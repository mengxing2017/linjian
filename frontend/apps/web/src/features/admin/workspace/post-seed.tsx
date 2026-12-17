import { RequiredField, RequiredLabel } from '../../../shared/required-label'
import { EmojiText } from '../../../shared/emoji/emoji-text'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Input, Modal, Select, Space, Table, Tabs, Tag, Upload } from 'antd'
import { ApiError, browserClient, createHomeMenuClient, postImageAssetIds, postSeed, workspace, type SeedBatch, type SeedPreviewInput, type SeedRow } from './api'
import { ReviewImage } from './review-image'
import { SeedPublishTimeField } from './seed-publish-time-field'
import { AvatarTile, SeedAvatarPicker } from './seed-avatar-picker'
import './post-seed.css'
import { formatAdminDateTime } from '../../../shared/format-date'
import { fromBeijingInput, toBeijingInput } from '../../../shared/beijing-time'
import { PaginationControls } from '../../../shared/pagination-controls'
import { useSchoolPermission } from './permissions-context'
import { SeedAuthorSelect } from './seed-author-select'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'

const homeMenu = createHomeMenuClient(browserClient)
function blank(index: number) {
  return {
    author_key: `author-${index}`,
    title: '',
    content: '',
    tags: [],
    image_asset_ids: [],
    display_published_at: fromBeijingInput(toBeijingInput()),
  } satisfies SeedRow
}
export function PostSeed({
  school,
  saved,
  onBlockingChange,
  onOpenPost,
}: {
  school: string
  saved: () => Promise<unknown>
  onBlockingChange: (value: boolean) => void
  onOpenPost?: (id: string) => void
}) {
  const can = useSchoolPermission()
  const cache = useQueryClient()
  const capture = useOperationScope(school)
  const actionPending = useRef(false)
  const [name, setName] = useState('校园运营发帖')
  const [rows, setRows] = useState<SeedRow[]>([blank(1)])
  const [authors, setAuthors] = useState<SeedPreviewInput['authors']>([{ key: 'author-1' }])
  const [preview, setPreview] = useState<SeedBatch>()
  const [completed, setCompleted] = useState<SeedBatch>()
  const [busy, setBusy] = useState(false)
  const [uploadingKey, setUploadingKey] = useState<string>()
  const uploading = !!uploadingKey
  const [failedUpload, setFailedUpload] = useState<{ key: string; file: File; message: string }>()
  const uploadPending = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState('')
  const [tab, setTab] = useState('create')
  const [page, setPage] = useState(1)
  const [state, setState] = useState('committed')
  const [reason, setReason] = useState('')
  const [revoking, setRevoking] = useState(false)
  const [invalidTimes, setInvalidTimes] = useState<string[]>([])
  const nextAuthor = useRef(2)
  const commitKey = useRef('')
  const locked = busy || uncertain || uploading || !can('content.simulation.manage')
  useEffect(() => {
    onBlockingChange(busy || uncertain || uploading)
    return () => onBlockingChange(false)
  }, [busy, uncertain, uploading, onBlockingChange])
  const batches = useQuery({
    queryKey: ['linjian', 'seed-batches', school, page, state],
    queryFn: ({ signal }) => postSeed.list(school, page, state, signal),
    enabled: can('content.simulation.manage'),
  })
  const avatars = useQuery({
    queryKey: ['linjian', 'seed-avatars', school],
    queryFn: ({ signal }) => postSeed.avatars(school, signal),
    enabled: can('content.simulation.manage'),
  })
  const tags = useQuery({
    queryKey: ['linjian', 'post-editor-tags', school],
    queryFn: ({ signal }) => homeMenu.public(school, signal),
    enabled: can('content.simulation.manage'),
    retry: false,
  })
  const detail = useQuery({
    queryKey: ['linjian', 'seed-batch', school, selected],
    queryFn: ({ signal }) => postSeed.detail(school, selected, signal),
    enabled: !!selected && can('content.simulation.manage'),
  })
  const [itemPage, setItemPage] = useState(1)
  const items = useQuery({
    queryKey: ['linjian', 'seed-items', school, selected, itemPage],
    queryFn: ({ signal }) => postSeed.items(school, selected, itemPage, signal),
    enabled: !!selected && can('content.simulation.manage'),
  })
  function edit(index: number, update: Partial<SeedRow>) {
    setPreview(undefined)
    setRows((old) => old.map((row, position) => (position === index ? { ...row, ...update } : row)))
  }
  async function uploadImage(key: string, file: File) {
    if (uploadPending.current || busy || uncertain) return
    setPreview(undefined)
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024) {
      setFailedUpload({ key, file, message: '请选择不超过 5 MiB 的 PNG、JPEG、GIF 或 WebP 图片' })
      return
    }
    const active = capture()
    uploadPending.current = true
    setUploadingKey(key)
    setFailedUpload(undefined)
    try {
      const result = await workspace.upload(school, file)
      const [asset] = postImageAssetIds(school, [result.url])
      if (active()) setRows(old => old.map(row => row.author_key === key
        ? { ...row, image_asset_ids: [...(row.image_asset_ids ?? []), asset] } : row))
    } catch (failure) {
      if (active()) setFailedUpload({ key, file, message: failure instanceof Error ? failure.message : '图片上传失败' })
    } finally {
      uploadPending.current = false
      if (active()) setUploadingKey(undefined)
    }
  }
  function authorEdit(key: string, update: Partial<SeedPreviewInput['authors'][number]>) {
    setPreview(undefined)
    setAuthors((old) =>
      old.map((author) => (author.key === key ? { ...author, ...update } : author)),
    )
  }
  async function act(action: () => Promise<unknown>) {
    if (actionPending.current) return
    const active = capture()
    actionPending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      if (active()) setError(failure instanceof Error ? failure.message : '操作失败')
    } finally {
      actionPending.current = false
      if (active()) setBusy(false)
    }
  }
  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['linjian', 'seed-batches', school] }),
      cache.invalidateQueries({ queryKey: ['linjian', 'seed-batch', school] }),
      cache.invalidateQueries({ queryKey: ['linjian', 'seed-items', school] }),
      cache.invalidateQueries({ queryKey: ['linjian', 'seed-authors', school] }),
      saved(),
    ])
  }
  return (
    <div className="post-seed">
      <Alert
        type="info"
        title="仿真帖子仅在站内展示，按学校设置审核。可设置任意展示时间；审核通过且到达设定时间后，用户才能看到。实际创建时间和注册统计不受影响。"
      />
      {(error || batches.error || detail.error || items.error) && (
        <Alert
          type="error"
          title={error || (batches.error ?? detail.error ?? items.error)?.message}
        />
      )}
      {uncertain && (
        <Alert
          type="warning"
          title="提交结果尚未确认，请使用原请求重试确认；确认前不能修改或关闭。"
        />
      )}
      <Tabs
        activeKey={tab}
        onChange={(value) => {
          if (!locked) setTab(value)
        }}
        items={[
          {
            key: 'create',
            label: '发布仿真帖子',
            children: (
              <div>
                <label className="seed-batch-field"><span><RequiredLabel>批次名称</RequiredLabel>（{rows.length} / 50 篇）</span>
                  <Input aria-required aria-label="批次名称" maxLength={100} value={name} disabled={locked}
                    onChange={(event) => { setName(event.target.value); setPreview(undefined) }} />
                </label>
                {tags.isError && <Alert type="warning" title="标签列表加载失败，仍可手动输入标签" action={<Button disabled={locked} onClick={() => void tags.refetch()}>重试</Button>} />}
                {rows.map((row, index) => {
                  const author = authors.find((candidate) => candidate.key === row.author_key)!
                  return (
                    <Card className="seed-post-card" key={row.author_key} title={`帖子 ${index + 1}`}
                      style={{ marginBottom: 16 }}
                      extra={<Button aria-label={`移除帖子 ${index + 1}`} disabled={locked || rows.length === 1} onClick={() => {
                        setPreview(undefined)
                        setRows((old) => old.filter((_, position) => position !== index))
                        setFailedUpload(old => old?.key === row.author_key ? undefined : old)
                        setAuthors((old) => old.filter((candidate) => candidate.key !== row.author_key))
                        setInvalidTimes((old) => old.filter((key) => key !== row.author_key))
                      }}>移除</Button>}>
                      <div className="seed-content">
                        <label>标题（选填）<Input aria-label={`标题 ${index + 1}`} placeholder="标题（选填）"
                          value={row.title} disabled={locked} onChange={(event) => edit(index, { title: event.target.value })} /></label>
                        <label><RequiredLabel>正文</RequiredLabel><Input.TextArea aria-required aria-label={`正文 ${index + 1}`} rows={4} value={row.content}
                          disabled={locked} onChange={(event) => edit(index, { content: event.target.value })} /></label>
                        <label>标签（选填）<Select mode="tags" aria-label={`标签 ${index + 1}`} placeholder="选择或输入标签"
                          tokenSeparators={[',', '，']} value={row.tags} disabled={locked} loading={tags.isFetching}
                          options={tags.data?.tags.map(tag => ({ value: tag.name, label: tag.name }))}
                          onChange={(value) => edit(index, { tags: value })} /></label>
                        <div className="seed-images">
                          <strong>图片（选填） {(row.image_asset_ids ?? []).length} / 9</strong>
                          <p className="seed-field-hint">第一张为主图；每张不超过 5 MiB，支持 PNG、JPEG、GIF、WebP，上传后转为静态 JPEG。</p>
                          <div className="seed-image-grid">{(row.image_asset_ids ?? []).map((asset, position) => <div className="seed-image-card" key={asset}>
                            <ReviewImage school={school} source={`/api/v1/schools/${encodeURIComponent(school)}/media/${asset}`} index={position} attachmentLabel={`帖子 ${index + 1} 图片`} />
                            {position === 0 && <Tag color="blue" className="seed-image-cover">主图</Tag>}
                            <div className="seed-image-actions"><Button type="link" size="small" disabled={locked || position === 0} aria-label={position === 0 ? `帖子 ${index + 1} 主图` : `帖子 ${index + 1} 图片 ${position + 1} 设为主图`} onClick={() => edit(index, { image_asset_ids: [asset, ...(row.image_asset_ids ?? []).filter((_, i) => i !== position)] })}>{position === 0 ? '主图' : '设为主图'}</Button>
                            <Button type="link" size="small" disabled={locked} danger aria-label={`移除图片 ${position + 1}`} onClick={() => edit(index, { image_asset_ids: (row.image_asset_ids ?? []).filter((_, i) => i !== position) })}>移除</Button></div>
                          </div>)}
                          {(row.image_asset_ids ?? []).length < 9 && <Upload accept="image/png,image/jpeg,image/gif,image/webp" showUploadList={false} disabled={locked || !!failedUpload} beforeUpload={file => { void uploadImage(row.author_key, file); return false }}>
                            <Button className="seed-image-upload" loading={uploadingKey === row.author_key} disabled={locked || !!failedUpload} aria-label={`帖子 ${index + 1} 上传图片`}><span className="seed-image-plus">＋</span>上传图片</Button>
                          </Upload>
                          }</div>
                          {failedUpload?.key === row.author_key && <Alert type="error" title={failedUpload.message} action={<Space><Button disabled={locked} onClick={() => void uploadImage(row.author_key, failedUpload.file)}>重试</Button><Button disabled={locked} onClick={() => setFailedUpload(undefined)}>移除</Button></Space>} />}
                        </div>
                      </div>
                      <section className="seed-author-section" aria-label={`帖子作者 ${index + 1}`}>
                        <div className="seed-author-fields">
                          <label>发帖作者（可输入昵称搜索）<SeedAuthorSelect school={school} label={`作者 ${index + 1}`}
                            disabled={locked} value={author.existing_id}
                            change={(existing_id) => authorEdit(row.author_key, { existing_id })} /></label>
                          {!author.existing_id && <label>昵称（留空随机）<Input aria-label={`昵称 ${index + 1}`}
                            placeholder="留空随机昵称" maxLength={100} value={author.nickname ?? ''} disabled={locked}
                            onChange={(event) => authorEdit(row.author_key, { nickname: event.target.value || null })} /></label>}
                        </div>
                        {!author.existing_id ? <>
                          {avatars.error && <Alert type="error" title="头像目录加载失败" action={<Button disabled={locked} onClick={() => void avatars.refetch()}>重试目录</Button>} />}
                          <SeedAvatarPicker school={school} slots={(avatars.data?.items ?? []).map(({ slot }) => slot)}
                            label={`帖子 ${index + 1}`} value={author.avatar_id} disabled={locked}
                            onChange={(avatar_id) => authorEdit(row.author_key, { avatar_id })} />
                        </> : <p className="seed-field-hint">复用作者的现有昵称与头像，不在此修改。</p>}
                      </section>
                      <SeedPublishTimeField label={`发布时间 ${index + 1}`} disabled={locked}
                        value={toBeijingInput(row.display_published_at)}
                        onChange={(value) => edit(index, { display_published_at: fromBeijingInput(value) })}
                        onDirty={() => setPreview(undefined)}
                        onValidityChange={(valid) => setInvalidTimes((old) => valid
                          ? old.filter((key) => key !== row.author_key)
                          : old.includes(row.author_key) ? old : [...old, row.author_key])} />
                    </Card>
                  )
                })}
                <Button className="seed-add-row" disabled={locked || rows.length >= 50} onClick={() => {
                  const index = nextAuthor.current++
                  setPreview(undefined)
                  setRows((old) => [...old, blank(index)])
                  setAuthors((old) => [...old, { key: `author-${index}` }])
                }}>添加一行</Button>
                <div className="seed-create-actions">
                  <Button type="primary" disabled={locked || !!failedUpload || !name.trim() || invalidTimes.length > 0}
                    loading={busy} onClick={() => void act(async () => {
                      const result = await postSeed.preview(school, { name, authors, rows })
                      setPreview(result)
                      commitKey.current = crypto.randomUUID()
                    })}>生成预览</Button>
                </div>
                {preview && (
                  <>
                    <Alert
                      type={preview.preview_payload.errors.length ? 'error' : 'success'}
                      title={`审核方式：${preview.preview_payload.audit_mode === 'auto' ? '自动审核' : '人工待审'}；预览到期：${formatAdminDateTime(preview.expires_at)}`}
                      description={preview.preview_payload.errors
                        .map((item) => `第 ${item.row} 行：${item.message}`)
                        .join('；')}
                    />
                    <Table
                      rowKey="preview_row"
                      pagination={false}
                      dataSource={preview.preview_payload.rows.map((row, index) => ({
                        ...row,
                        preview_row: index + 1,
                      }))}
                      columns={[
                        { title: '内容概览', render: (_, _row, index) => <EmojiText text={preview.row_labels[index]} segments={preview.row_labels_segments?.[index]} /> },
                        { title: '图片', render: (_, row) => <div><span>{(row.image_asset_ids ?? []).length} 张</span><Space wrap>{(row.image_asset_ids ?? []).map((asset, index) => <div key={asset}><ReviewImage school={school} source={`/api/v1/schools/${encodeURIComponent(school)}/media/${asset}`} index={index} attachmentLabel="预览图片" />{index === 0 && <Tag>主图</Tag>}</div>)}</Space></div> },
                        {
                          title: '作者',
                          render: (_, row) =>
                            preview.preview_payload.authors.find(
                              (author) => author.key === row.author_key,
                            )?.nickname,
                        },
                        {
                          title: '头像',
                          render: (_, row) => {
                            const author = preview.preview_payload.authors.find(
                              (candidate) => candidate.key === row.author_key,
                            )!
                            return (
                              <AvatarTile
                                school={school}
                                slot={author.avatar_id}
                                author={author.existing ? author.id : undefined}
                              />
                            )
                          },
                        },
                        {
                          title: '展示时间',
                          render: (_, row) => <div>{formatAdminDateTime(row.display_published_at)}
                            <p className="seed-field-hint">{Date.parse(row.display_published_at) > Date.now()
                              ? '待展示：到时且审核通过后可见' : '已到展示时间，仍需满足审核与可见性条件'}</p></div>,
                        },
                      ]}
                    />
                    <Button
                      type="primary"
                      loading={busy}
                      disabled={
                        busy ||
                        !can('content.simulation.manage') ||
                        !!preview.preview_payload.errors.length
                      }
                      onClick={() =>
                        void act(async () => {
                          let result: SeedBatch
                          try {
                            result = await postSeed.commit(school, preview.id, {
                              revision: preview.revision,
                              digest: preview.preview_digest,
                              idempotency_key: commitKey.current,
                            })
                          } catch (failure) {
                            const uncertainResult =
                              !(failure instanceof ApiError) ||
                              failure.status === 0 ||
                              failure.status >= 500
                            setUncertain(uncertainResult)
                            if (!uncertainResult) setPreview(undefined)
                            throw failure
                          }
                          setUncertain(false)
                          setCompleted(result)
                          setPreview(undefined)
                          setSelected(result.id)
                          setItemPage(1)
                          setTab('batches')
                          await refresh()
                        })
                      }
                    >
                      {uncertain ? '使用原请求确认结果' : '确认提交批次'}
                    </Button>
                  </>
                )}
              </div>
            ),
          },
          {
            key: 'batches',
            label: '批次管理',
            children: (
              <Space orientation="vertical" style={{ width: '100%' }}>
                {completed && (
                  <Alert
                    type="success"
                    title={`批次「${completed.name}」已提交`}
                    description={`共 ${completed.post_count} 篇；待审 ${completed.preview_payload.audit_mode === 'manual' ? completed.post_count : 0} 篇，通过 ${completed.preview_payload.audit_mode === 'auto' ? completed.post_count : 0} 篇。仅站内展示，不推送来源。`}
                  />
                )}
                <Select
                  aria-label="批次状态"
                  value={state}
                  disabled={locked}
                  onChange={(value) => {
                    setState(value)
                    setPage(1)
                  }}
                  options={[
                    { value: 'committed', label: '已提交' },
                    { value: 'revoked', label: '已撤销' },
                  ]}
                />
                <Table
                  rowKey="id"
                  loading={batches.isFetching}
                  pagination={false}
                  dataSource={batches.data?.items}
                  columns={[
                    { title: '批次', dataIndex: 'name' },
                    { title: '操作者', dataIndex: 'created_by', ellipsis: true },
                    {
                      title: '实际提交时间',
                      render: (_, batch) => batch.committed_at && formatAdminDateTime(batch.committed_at),
                    },
                    {
                      title: '操作',
                      fixed: 'right',
                      render: (_, batch) => (
                        <Button
                          disabled={locked}
                          onClick={() => {
                            setSelected(batch.id)
                            setItemPage(1)
                          }}
                        >
                          查看
                        </Button>
                      ),
                    },
                  ]}
                />
                {(page > 1 || batches.data?.page?.has_more) && (
                  <PaginationControls
                    page={page}
                    more={batches.data?.page?.has_more}
                    busy={locked || batches.isFetching}
                    subject="批次"
                    change={setPage}
                  />
                )}
                {detail.data && (
                  <Card title={detail.data.name}>
                    <p>
                      <Tag>{detail.data.state === 'revoked' ? '已撤销' : '已提交'}</Tag>帖子{' '}
                      {detail.data.post_count} 篇；真实互动 {detail.data.interaction_count} 条
                    </p>
                    <Table
                      rowKey="id"
                      pagination={false}
                      dataSource={items.data?.items}
                      columns={[
                        {
                          title: '内容概览',
                          render: (_, item) =>
                            onOpenPost && can('content.post.read') ? (
                              <Button
                                type="link"
                                disabled={locked}
                                onClick={() => onOpenPost(item.id)}
                              >
                                {<EmojiText text={item.display_label} segments={item.display_label_segments} />}
                              </Button>
                            ) : (
                              <EmojiText text={item.display_label} segments={item.display_label_segments} />
                            ),
                        },
                        { title: '作者', dataIndex: 'author_nickname' },
                        { title: '图片', render: (_, item) => item.images?.length ? <Space wrap>{item.images.map((source, index) => <ReviewImage key={source} school={school} source={source} index={index} attachmentLabel="批次帖子图片" />)}</Space> : '—' },
                        { title: '审核状态', dataIndex: 'audit_status' },
                        { title: '展示状态', dataIndex: 'visibility' },
                        {
                          title: '展示时间',
                          render: (_, item) => <div>{formatAdminDateTime(item.display_published_at)}
                            <p className="seed-field-hint">{Date.parse(item.display_published_at) > Date.now()
                              ? '待展示：到时且审核通过后可见' : '已到展示时间，仍需满足审核与可见性条件'}</p></div>,
                        },
                      ]}
                    />
                    {(itemPage > 1 || items.data?.page?.has_more) && (
                      <PaginationControls
                        page={itemPage}
                        more={items.data?.page?.has_more}
                        busy={locked || items.isFetching}
                        subject="批次帖子"
                        change={setItemPage}
                      />
                    )}
                    {detail.data.state === 'committed' && (
                      <Button
                        danger
                        disabled={locked}
                        onClick={() => {
                          setReason('')
                          setRevoking(true)
                        }}
                      >
                        撤销整批
                      </Button>
                    )}
                  </Card>
                )}
              </Space>
            ),
          },
        ]}
      />
      <Modal
        title="确认撤销仿真发帖批次"
        open={revoking}
        confirmLoading={busy}
        okButtonProps={{ disabled: !reason.trim() || !can('content.simulation.manage') }}
        onCancel={() => {
          if (!busy) setRevoking(false)
        }}
        onOk={() =>
          void act(async () => {
            if (detail.data) {
              const active = capture()
              await postSeed.revoke(school, detail.data.id, detail.data.revision, reason)
              if (!active()) return
              notifySuccess('批次已撤销，相关帖子已下架')
              setRevoking(false)
              await refreshAfterWrite(refresh, () => { if (active()) setError('批次已撤销，列表刷新失败，请刷新查看') })
            }
          })
        }
      >
        <p>本批次帖子将下架且不能恢复公开。真实互动、作者和审计记录保留，不影响其他批次。</p>
        <RequiredField label="撤销原因">{field => <Input.TextArea
          {...field}
          value={reason}
          maxLength={500}
          disabled={busy}
          onChange={(event) => setReason(event.target.value)}
        />}</RequiredField>
      </Modal>
    </div>
  )
}
