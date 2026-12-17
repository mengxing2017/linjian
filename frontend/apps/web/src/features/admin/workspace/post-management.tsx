import { RequiredField } from '../../../shared/required-label'
import { useSchoolPermission } from './permissions-context'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Space, Table, Drawer } from 'antd'
import { workspace, type PostManagementFilter, type PostManagementView } from './api'
import { formatAdminDateTime } from '../../../shared/format-date'
import { PaginationControls } from '../../../shared/pagination-controls'
import { postColumns } from './post-columns'
import { ReviewDetail } from './post-reviews'
import { PostEditor } from './post-editor'
import { PostImport } from './post-import'
import { PostSeed } from './post-seed'
import { PostFilters } from './post-filters'
import { PostRowActions } from './post-actions'
import { PostRecommendation, recommendationStates } from './post-recommendation'
import { movePost } from './post-sort'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
export function PostManagement({
  school,
  platformAdmin,
  schoolAdmin = false,
  context,
  publisherId,
}: {
  school: string
  platformAdmin: boolean
  schoolAdmin?: boolean
  context?: string
  publisherId?: string
}) {
  const can = useSchoolPermission()
  const capture = useOperationScope(school)
  const actionPending = useRef(false)
  const [seeding, setSeeding] = useState(false)
  const [seedBlocking, setSeedBlocking] = useState(false)
  const [filter, setFilter] = useState<PostManagementFilter>({ page: 1 }),
    [selected, setSelected] = useState(''),
    [editor, setEditor] = useState<string>(),
    [importing, setImporting] = useState(false)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [sorting, setSorting] = useState(false),
    [draft, setDraft] = useState<PostManagementView[]>(),
    [orderConflict, setOrderConflict] = useState(false)
  const [offline, setOffline] = useState<PostManagementView>(),
    [reason, setReason] = useState('')
  const [recommendation, setRecommendation] = useState(''),
    [recommendationBlocking, setRecommendationBlocking] = useState(false)
  const dragged = useRef('')
  const cache = useQueryClient()
  const q = useQuery({
    queryKey: ['linjian', 'post-management', school, filter],
    queryFn: ({ signal }) => workspace.postManagement.list(school, filter, signal),
    refetchOnWindowFocus: !sorting,
    refetchOnReconnect: !sorting,
  })
  const page = filter.page ?? 1
  const rows = draft ?? q.data?.items ?? []
  function change(patch: Partial<PostManagementFilter>) {
    setFilter((old) => ({ ...old, ...patch, page: 1 }))
    setSelected('')
    setDraft(undefined)
    setError('')
  }
  async function saved() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['linjian', 'post-management', school] }),
      cache.invalidateQueries({
        queryKey: ['linjian', 'post-review', school],
        refetchType: 'none',
      }),
      cache.invalidateQueries({ queryKey: ['linjian', 'post-edit', school], refetchType: 'none' }),
      cache.invalidateQueries({ queryKey: ['linjian', 'source-outbox', school] }),
      cache.invalidateQueries({ queryKey: ['linjian', 'source-outbox-detail', school] }),
      cache.invalidateQueries({ queryKey: ['business'] }),
    ])
  }
  async function act(action: () => Promise<unknown>) {
    if (busy || actionPending.current) return
    const active = capture()
    actionPending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      if (!active()) return
      notifySuccess('帖子状态已更新')
      if (!await refreshAfterWrite(saved, () => { if (active()) setError('帖子状态已更新，列表刷新失败，请刷新查看') }) || !active()) return
      if (
        cache.getQueryData<{ items: PostManagementView[] }>([
          'linjian',
          'post-management',
          school,
          filter,
        ])?.items.length === 0 &&
        page > 1
      )
        setFilter((old) => ({ ...old, page: page - 1 }))
    } catch (e) {
      if (!active()) return
      setError((e as Error).message)
      await q.refetch()
    } finally {
      actionPending.current = false
      if (active()) setBusy(false)
    }
  }
  function beginSort(is_top: boolean) {
    setFilter({ page: 1, is_top })
    setDraft(undefined)
    setOrderConflict(false)
    setSorting(true)
    setSelected('')
    setError('')
  }
  async function saveOrder() {
    if (!q.data || !draft || orderConflict || actionPending.current) return
    const active = capture()
    actionPending.current = true
    setBusy(true)
    setError('')
    try {
      await workspace.postManagement.reorder(school, {
        order_revision: q.data.order_revision,
        is_top: !!filter.is_top,
        page,
        page_size: 30,
        original: q.data.items.map(({ id, revision }) => ({ id, revision })),
        ordered_ids: draft.map((r) => r.id),
      })
      if (!active()) return
      setDraft(undefined)
      notifySuccess('帖子排序已保存')
      await refreshAfterWrite(saved, () => { if (active()) setError('帖子排序已保存，列表刷新失败，请刷新查看') })
    } catch (e) {
      if (!active()) return
      setError((e as Error).message)
      setDraft(undefined)
      setOrderConflict(true)
    } finally {
      actionPending.current = false
      if (active()) setBusy(false)
    }
  }
  const disabled = busy || q.isFetching || !!q.error
  return (
    <Space orientation="vertical" className="full-width">
      {(error || q.error) && <Alert type="error" title={error || q.error?.message} />}
      {orderConflict && (
        <Alert type="warning" title="排序未保存，已恢复原顺序。请重新加载列表后再排序。" />
      )}
      <div className="content-management-toolbar">
        {sorting ? (
          <Space wrap>
            <p>
              当前仅排序{filter.is_top ? '置顶' : '普通'}
              帖子。可拖动行，或使用上移、下移；仅影响当前页。
            </p>
            <Button
              disabled={disabled || !draft || orderConflict || !can('content.post.pin')}
              onClick={() => void saveOrder()}
            >
              保存排序
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setDraft(undefined)
                setSorting(false)
                setOrderConflict(false)
              }}
            >
              退出排序
            </Button>
          </Space>
        ) : (
          <>
            <PostFilters filter={filter} change={change} />
            <Space wrap>
              {can('content.simulation.manage') && (
                <Button onClick={() => setSeeding(true)}>仿真发帖与批次</Button>
              )}
              {platformAdmin && (
                <>
                  <Button type="primary" onClick={() => setEditor('')}>
                    添加
                  </Button>
                  <Button onClick={() => setImporting(true)}>导入</Button>
                </>
              )}
              <Button
                disabled={disabled || !can('content.post.pin')}
                onClick={() => beginSort(false)}
              >
                普通排序
              </Button>
              <Button
                disabled={disabled || !can('content.post.pin')}
                onClick={() => beginSort(true)}
              >
                置顶排序
              </Button>
            </Space>
          </>
        )}
        <Button
          loading={q.isFetching}
          disabled={busy}
          onClick={() => {
            setDraft(undefined)
            void q.refetch().then((result) => {
              if (result.isSuccess) {
                setOrderConflict(false)
                setError('')
              }
            })
          }}
        >
          刷新
        </Button>
      </div>
      <Table<PostManagementView>
        className="linjian-data-table"
        tableLayout="fixed"
        rowKey="id"
        pagination={false}
        loading={q.isFetching || busy}
        dataSource={rows}
        scroll={{ x: sorting ? 1880 : 2000 }}
        onRow={(row, index) =>
          sorting
            ? {
                draggable: !disabled && !orderConflict,
                onDragStart: () => {
                  dragged.current = row.id
                },
                onDragOver: (e) => e.preventDefault(),
                onDrop: (e) => {
                  e.preventDefault()
                  if (!disabled && !orderConflict)
                    setDraft(movePost(rows, dragged.current, index ?? 0))
                },
              }
            : {}
        }
        columns={[
          ...postColumns(
            school,
            setSelected,
            {
              disabled: disabled || sorting || !can('content.post.pin'),
              toggle: (row) =>
                void act(() => workspace.postManagement.pin(school, row.id, row.revision, !row.is_top)),
            },
            {
              disabled: disabled || sorting || !can('content.post.visibility'),
              change: (row, visibility) => {
                if (visibility === 'offline') {
                  setOffline(row)
                  setReason('')
                } else {
                  void act(() => workspace.postManagement.status(school, row.id, row.revision, visibility))
                }
              },
            },
          ),
          {
            title: '最近推送',
            width: 180,
            render: (_, row) =>
              row.source_summary ? (
                <span>
                  {recommendationStates[row.source_summary.state]}
                  <br />
                  {formatAdminDateTime(row.source_summary.created_at)}
                </span>
              ) : (
                '尚无推送记录'
              ),
          },
          {
            title: '操作',
            fixed: 'right',
            width: sorting ? 150 : 220,
            render: (_, row, index) =>
              sorting ? (
                <Space>
                  <Button
                    aria-label={`上移 ${row.display_label}`}
                    disabled={disabled || orderConflict || index === 0}
                    onClick={() => setDraft(movePost(rows, row.id, index - 1))}
                  >
                    上移
                  </Button>
                  <Button
                    aria-label={`下移 ${row.display_label}`}
                    disabled={disabled || orderConflict || index === rows.length - 1}
                    onClick={() => setDraft(movePost(rows, row.id, index + 1))}
                  >
                    下移
                  </Button>
                </Space>
              ) : (
                <PostRowActions
                  school={school}
                  row={row}
                  disabled={disabled}
                  canRestrict={(platformAdmin || (schoolAdmin && can('content.post.visibility'))) && typeof row.admin_author_only === 'boolean'}
                  review={setSelected}
                  recommend={q.data?.can_recommend ? setRecommendation : undefined}
                  edit={setEditor}
                  act={act}
                />
              ),
          },
        ]}
      />
      <PaginationControls
        page={page}
        more={q.data?.page?.has_more}
        busy={disabled || !!draft || orderConflict}
        change={(value) => {
          setFilter((old) => ({ ...old, page: value }))
          setDraft(undefined)
        }}
      />
      <Drawer
        open={!!recommendation}
        title="推送"
        size="large"
        closable={!recommendationBlocking}
        mask={{ closable: !recommendationBlocking }}
        onClose={() => {
          if (!recommendationBlocking) setRecommendation('')
        }}
        destroyOnHidden
      >
        {recommendation && (
          <PostRecommendation
            autoOpen
            platformAdmin={platformAdmin}
            key={`${school}:${recommendation}`}
            school={school}
            id={recommendation}
            saved={saved}
            onBlockingChange={setRecommendationBlocking}
          />
        )}
      </Drawer>
      {selected && (
        <ReviewDetail
          management
          key={selected}
          school={school}
          id={selected}
          close={() => setSelected('')}
          saved={saved}
        />
      )}
      {editor !== undefined && (
        <PostEditor
          context={context}
          key={`${school}:${editor}`}
          school={school}
          id={editor || undefined}
          close={() => setEditor(undefined)}
          saved={saved}
        />
      )}
      <Drawer
        title="仿真发帖管理"
        size="large"
        open={seeding}
        closable={!seedBlocking}
        mask={{ closable: !seedBlocking }}
        onClose={() => {
          if (!seedBlocking) setSeeding(false)
        }}
        destroyOnHidden
      >
        {seeding && (
          <PostSeed
            key={school}
            school={school}
            saved={saved}
            onBlockingChange={setSeedBlocking}
            onOpenPost={(id) => {
              setSeeding(false)
              setSelected(id)
            }}
          />
        )}
      </Drawer>
      {importing && (
        <PostImport
          owner={publisherId}
          context={context}
          school={school}
          close={() => setImporting(false)}
          saved={saved}
        />
      )}
      <Modal
        open={!!offline}
        title="系统下架"
        confirmLoading={busy}
        okButtonProps={{ disabled: !reason.trim() }}
        onCancel={() => setOffline(undefined)}
        onOk={() => {
          const row = offline
          if (row)
            void act(async () => {
              await workspace.postManagement.status(school, row.id, row.revision, 'offline', reason)
              setOffline(undefined)
            })
        }}
      >
        <RequiredField label="下架原因">{field => <Input.TextArea
          {...field}
          placeholder="请填写下架原因"
          value={reason}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
        />}</RequiredField>
      </Modal>
    </Space>
  )
}
