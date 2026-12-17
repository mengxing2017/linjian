import { RequiredLabel } from '../../../shared/required-label'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Flex, Input, Modal, Select, Space, Spin, Switch, Table, type MenuProps, type TableColumnsType } from 'antd'
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { formatAdminDateTime } from '../../../shared/format-date'
import { notifySuccess } from '../../../shared/notify'
import { PaginationControls } from '../../../shared/pagination-controls'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { actionColumn, RowActions } from '../../../shared/row-actions'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { browserClient, createHomeMenuClient, requestMultipart, type HomeMenuImport, type HomeMenuQuery, type HomeMenuSettings, type HomeMenuTag, type TagInput } from './api'
import { enableOptions, HomeMenuToolbar, menuOptions, sourceOptions } from './home-menu-toolbar'
import { useSchoolPermission } from './permissions-context'
import './home-menu.css'

const initialTag: TagInput = { name: '', menu_status: 'shown', enable_status: 'enabled' }
const initialQuery: HomeMenuQuery = { page: 1 }
const template = '\ufeff菜单/标签名称,菜单状态,是否启用,排序,来源类型\r\n'

type Access = { edit: boolean; settings: boolean; remove: boolean; reorder: boolean; import: boolean }
type DrawerState =
  | { kind: 'settings'; form?: HomeMenuSettings; conflict?: boolean }
  | { kind: 'edit'; id?: string; form: TagInput }
  | { kind: 'import'; preview?: HomeMenuImport }
type Ordering = { tags: HomeMenuTag[]; revision: number }

function download(data: ArrayBuffer, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '操作失败'
}

export function HomeMenu({ school, canEdit }: { school: string; canEdit: boolean }) {
  const can = useSchoolPermission()
  if (!can('school.home_menu.read')) return null
  const access = {
    edit: canEdit && can('school.home_menu.write'),
    settings: can('school.home_menu.settings.update'),
    remove: can('school.home_menu.delete'),
    reorder: can('school.home_menu.reorder'),
    import: can('school.home_menu.import'),
  }
  const scope = `${school}:${Object.values(access).map(Number).join('')}`
  return <SchoolHomeMenu key={scope} school={school} scope={scope} access={access} />
}

function SchoolHomeMenu({ school, scope, access }: { school: string; scope: string; access: Access }) {
  const [api] = useState(() => createHomeMenuClient(browserClient))
  const capture = useOperationScope(scope)
  const pending = useRef(false)
  const [query, setQuery] = useState(initialQuery)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showPreview, setShowPreview] = useState(false)
  const [previewTag, setPreviewTag] = useState('')
  const [drawer, setDrawer] = useState<DrawerState>()
  const [drawerError, setDrawerError] = useState('')
  const [deleting, setDeleting] = useState<HomeMenuTag>()
  const [deleteError, setDeleteError] = useState('')
  const [ordering, setOrdering] = useState<Ordering>()
  const drag = useRef<string>(undefined)
  const moreButton = useRef<ComponentRef<typeof Button>>(null)
  const cancelOrderButton = useRef<ComponentRef<typeof Button>>(null)
  const restoreOrderFocus = useRef(false)
  const result = useQuery({
    queryKey: ['school-home-menu-tags', scope, query],
    queryFn: () => api.search(school, query),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const homePreview = useQuery({
    queryKey: ['school-home-menu-preview', scope],
    queryFn: () => api.list(school),
    enabled: showPreview,
    retry: false,
  })
  const previewItems = (homePreview.data?.tags ?? [])
    .filter(tag => tag.source_type === 'admin' && tag.enable_status === 'enabled' && tag.menu_status !== 'hidden')
    .map(tag => ({ id: tag.id, label: tag.name, hot: tag.menu_status === 'hot' }))
  if (homePreview.data?.settings.latest_visible) {
    previewItems.unshift({ id: '', label: homePreview.data.settings.latest_label, hot: false })
  }
  const selectedPreview = previewItems.find(tag => tag.id === previewTag) ?? previewItems[0]
  const preview = drawer?.kind === 'import' ? drawer.preview : undefined
  const [expiredPreview, setExpiredPreview] = useState<HomeMenuImport>()
  useEffect(() => {
    if (!preview) return
    const timer = setTimeout(() => setExpiredPreview(preview), Math.max(0, Date.parse(preview.expires_at) - Date.now()))
    return () => clearTimeout(timer)
  }, [preview])

  const orderingActive = !!ordering
  useEffect(() => {
    if (busy) return
    if (orderingActive) cancelOrderButton.current?.focus()
    else if (restoreOrderFocus.current) {
      restoreOrderFocus.current = false
      moreButton.current?.focus()
    }
  }, [orderingActive, busy])

  async function run(operation: (active: () => boolean) => Promise<void>, report = setError) {
    if (pending.current) return
    const active = capture()
    pending.current = true
    setBusy(true)
    report('')
    try {
      await operation(active)
    } catch (failure) {
      if (active()) report(message(failure))
    } finally {
      pending.current = false
      if (active()) setBusy(false)
    }
  }

  function changeQuery(next: HomeMenuQuery) {
    if (pending.current) return
    setError('')
    setQuery(current => current.page === next.page && current.search === next.search && current.menu_status === next.menu_status &&
      current.source_type === next.source_type && current.enable_status === next.enable_status ? current : next)
  }

  async function refresh(active: () => boolean, action: string) {
    notifySuccess(action)
    if (showPreview) void homePreview.refetch()
    await refreshAfterWrite(() => result.refetch({ throwOnError: true }), () => {
      if (active()) setError(`${action}，但列表刷新失败，请重试加载列表。`)
    })
  }

  function openSettings() {
    if (pending.current) return
    setDrawer({ kind: 'settings' })
    readSettings()
  }

  function readSettings() {
    void run(async active => {
      const form = await api.getSettings(school)
      if (active()) setDrawer({ kind: 'settings', form })
    }, setDrawerError)
  }

  function saveSettings(form: HomeMenuSettings) {
    if (!access.settings || drawer?.kind !== 'settings' || drawer.conflict || !form.latest_label.trim()) return
    void run(async active => {
      const { latest_label, latest_visible, revision } = form
      try {
        await api.settings(school, { latest_label, latest_visible, revision })
      } catch (failure) {
        if (active() && failure && typeof failure === 'object' && 'status' in failure && failure.status === 409) {
          setDrawer({ kind: 'settings', form, conflict: true })
        }
        throw failure
      }
      if (!active()) return
      setDrawer(undefined)
      notifySuccess('默认菜单已保存')
    }, setDrawerError)
  }

  function edit(row?: HomeMenuTag) {
    if (!access.edit || pending.current) return
    setDrawerError('')
    const form = row ? { name: row.name, menu_status: row.menu_status, enable_status: row.enable_status, revision: row.revision } : initialTag
    setDrawer({ kind: 'edit', id: row?.id, form })
  }

  function startOrdering() {
    if (!access.reorder) return
    void run(async active => {
      const all = await api.list(school)
      if (!active()) return
      if (all.tags.length > 500) throw new Error('目录超过 500 条，不能排序')
      if (!all.tags.length) throw new Error('本校暂无可排序的标签')
      restoreOrderFocus.current = true
      setOrdering({ tags: all.tags, revision: all.settings.catalog_revision })
    })
  }

  function moveTag(from: number, to: number) {
    if (pending.current) return
    setOrdering(current => {
      if (!current || from < 0 || to < 0 || from === to || from >= current.tags.length || to >= current.tags.length) return current
      const tags = [...current.tags]
      const [tag] = tags.splice(from, 1)
      tags.splice(to, 0, tag)
      return { ...current, tags }
    })
  }

  function upload(file: File) {
    if (!access.import || pending.current) return
    setDrawer({ kind: 'import' })
    void run(async active => {
      const nextPreview = await requestMultipart<HomeMenuImport>(`/api/v1/schools/${encodeURIComponent(school)}/home-menu-imports`, file)
      if (active()) setDrawer({ kind: 'import', preview: nextPreview })
    }, setDrawerError)
  }

  function finishDrawerWrite(write: () => Promise<unknown>, action: string) {
    void run(async active => {
      await write()
      if (!active()) return
      setDrawer(undefined)
      await refresh(active, action)
    }, setDrawerError)
  }

  const actions: NonNullable<MenuProps['items']> = [
    ...(access.reorder ? [{ key: 'sort', label: '排序模式', onClick: startOrdering }] : []),
    ...(access.import ? [{ key: 'import', label: '导入标签', onClick: () => {
      moreButton.current?.focus()
      setDrawerError('')
      setDrawer({ kind: 'import' })
    } }, { key: 'template', label: '下载导入模板', onClick: () => {
      download(new TextEncoder().encode(template).buffer, 'home-menu-template.csv')
    } }] : []),
    { key: 'export', label: '导出当前筛选', onClick: () => void run(async active => {
      const data = await api.export(school, query)
      if (active()) download(data, 'home-menu-tags.csv')
    }) },
  ]

  const columns: TableColumnsType<HomeMenuTag> = [
    { title: '名称', width: 190, dataIndex: 'name' },
    { title: '菜单状态', width: 170, render: (_, row) => menuOptions.find(option => option.value === row.menu_status)?.label },
    { title: '来源', width: 105, render: (_, row) => sourceOptions.find(option => option.value === row.source_type)?.label },
    { title: '启用状态', width: 100, render: (_, row) => enableOptions.find(option => option.value === row.enable_status)?.label },
    { title: '排序', width: 75, dataIndex: 'sort_order' },
    { title: '创建时间', width: 170, render: (_, row) => formatAdminDateTime(row.created_at) },
    ...(access.edit || access.remove ? [actionColumn<HomeMenuTag>({ width: 135, render: row => <RowActions label={row.name} actions={[
      ...(access.edit ? [{ key: 'edit', disabled: busy, label: '编辑', onClick: () => edit(row) }] : []),
      ...(access.remove ? [{ key: 'delete', disabled: busy, label: '删除', danger: true, onClick: () => { setDeleteError(''); setDeleting(row) } }] : []),
    ]} /> })] : []),
  ]

  let drawerTitle: string | undefined, drawerContent: ReactNode, drawerAction: ReactNode
  if (drawer?.kind === 'settings') {
    const { form, conflict } = drawer
    drawerTitle = '默认菜单'
    drawerContent = form ? <Space orientation="vertical" className="full-width">
      <p>设置小程序首页默认菜单的名称与显隐，不修改标签目录。</p>
      <label className="home-menu-settings-field"><RequiredLabel required={access.settings}>菜单名称</RequiredLabel><Input aria-required={access.settings} aria-label="最新菜单名称" maxLength={50} value={form.latest_label}
        disabled={!access.settings || busy || conflict} onChange={event => setDrawer({ kind: 'settings', form: { ...form, latest_label: event.target.value } })} /></label>
      <Space><Switch aria-label="显示最新菜单" checked={form.latest_visible} disabled={!access.settings || busy || conflict}
        onChange={latest_visible => setDrawer({ kind: 'settings', form: { ...form, latest_visible } })} /><span>显示默认菜单</span></Space>
      {conflict && <Alert type="warning" title="配置已变化，请重新读取本校配置核对后再保存。重新读取成功将替换当前草稿。"
        action={<Button disabled={busy} onClick={readSettings}>重新读取设置</Button>} />}
    </Space> : busy ? <Spin aria-label="正在读取默认菜单" /> : <Button onClick={readSettings}>重试读取设置</Button>
    if (access.settings && form) drawerAction = <Button type="primary" loading={busy} disabled={conflict || !form.latest_label.trim()}
      onClick={() => saveSettings(form)}>保存默认菜单</Button>
  } else if (drawer?.kind === 'edit') {
    const { id, form } = drawer
    drawerTitle = id ? '编辑标签' : '添加标签'
    drawerContent = <div className="form-grid">
      <p className="form-wide">改名不会修改历史帖子的标签，筛选新名称只匹配新名称。</p>
      <label className="form-wide home-menu-settings-field"><RequiredLabel>标签名称</RequiredLabel><Input aria-required aria-label="标签名称" value={form.name} maxLength={50} disabled={busy}
        onChange={event => setDrawer({ ...drawer, form: { ...form, name: event.target.value } })} /></label>
      <label className="home-menu-settings-field">菜单状态<Select aria-label="菜单状态" popupMatchSelectWidth={false} value={form.menu_status} options={[...menuOptions]} disabled={busy}
        onChange={menu_status => setDrawer({ ...drawer, form: { ...form, menu_status } })} /></label>
      <label className="home-menu-settings-field">启用状态<Select aria-label="启用状态" value={form.enable_status} options={[...enableOptions]} disabled={busy}
        onChange={enable_status => setDrawer({ ...drawer, form: { ...form, enable_status } })} /></label>
    </div>
    drawerAction = <Button type="primary" loading={busy} disabled={!form.name.trim() || !access.edit}
      onClick={() => finishDrawerWrite(() => api.save(school, form, id), '标签已保存')}>保存</Button>
  } else if (drawer?.kind === 'import') {
    const expired = !!preview && expiredPreview === preview
    drawerTitle = '导入标签'
    drawerContent = <Space orientation="vertical" className="full-width">
      <p>请选择 CSV、XLS 或 XLSX 文件。导出文件含只读列，不能直接导入。</p>
      <input className="home-menu-file-input" type="file" aria-label="选择标签导入文件" accept=".csv,.xls,.xlsx" disabled={busy}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) upload(file) }} />
      {busy && !preview && <Spin aria-label="正在生成导入预览" />}
      {preview && <section aria-label="导入预览">
        <p>预览有效期至 {formatAdminDateTime(preview.expires_at)}。</p>
        {expired && <Alert type="warning" title="导入预览已过期，请重新选择文件。" />}
        {preview.errors.map((item, index) => <Alert key={`${item.row}-${index}`} type="error" title={`第 ${item.row} 行：${item.message}`} />)}
        {preview.rows.map(row => <div key={row.row}>第 {row.row} 行：{row.name} · {menuOptions.find(option => option.value === row.menu_status)?.label} · {enableOptions.find(option => option.value === row.enable_status)?.label} · {row.sort_order}</div>)}
      </section>}
    </Space>
    drawerAction = <Button type="primary" loading={busy} disabled={!access.import || !preview?.rows.length || !!preview.errors.length || expired}
      onClick={() => {
        if (preview && Date.parse(preview.expires_at) > Date.now()) finishDrawerWrite(() => api.commit(school, preview.id, preview.digest), '标签导入完成')
      }}>确认导入</Button>
  }

  return <section className="home-menu-page" aria-label="标签目录">
    {error && <Alert type="error" title={error} />}
    <div className="home-menu-preview">
      <Button aria-expanded={showPreview} onClick={() => setShowPreview(value => !value)}>首页分类预览</Button>
      {showPreview && (homePreview.isError ? <Button onClick={() => void homePreview.refetch()}>重试分类预览</Button>
        : homePreview.isPending ? <span role="status">加载中…</span>
          : previewItems.length ? <div className="home-menu-preview-strip" role="group" aria-label="首页分类">
            {previewItems.map(tag => <button key={tag.id} type="button" aria-pressed={selectedPreview?.id === tag.id} onClick={event => {
              setPreviewTag(tag.id)
              event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
            }}>{tag.hot && <small>热</small>}{tag.label}</button>)}
          </div> : <span>暂无可展示分类</span>)}
    </div>
    <div hidden={!!ordering}>
      <HomeMenuToolbar query={query} busy={busy} canEdit={access.edit} onQuery={changeQuery} onSettings={openSettings}
        onAdd={() => edit()} actions={actions} moreRef={moreButton} />
    </div>
    {!ordering ? <>
      {result.isError && <Alert type="error" title={`标签列表加载失败：${message(result.error)}`}
        action={<Button disabled={busy || result.isFetching} onClick={() => { setError(''); void result.refetch() }}>重试加载列表</Button>} />}
      <div className="home-menu-table">
        <Table className="linjian-data-table" tableLayout="fixed" rowKey="id" loading={result.isFetching} dataSource={result.data?.tags ?? []}
          pagination={false} scroll={{ x: access.edit || access.remove ? 945 : 810 }} columns={columns} locale={{ emptyText: '暂无符合条件的标签' }} />
      </div>
      <PaginationControls page={query.page ?? 1} more={result.data?.page.has_more} busy={busy || result.isFetching} subject="标签"
        change={page => changeQuery({ ...query, page })} />
    </> : <>
      <Flex align="center" justify="space-between" gap="small" wrap>
        <strong>排序模式 · 本校全部标签</strong>
        <Space><Button ref={cancelOrderButton} disabled={busy} onClick={() => { setError(''); setOrdering(undefined) }}>取消排序</Button>
          <Button type="primary" loading={busy} onClick={() => void run(async active => {
            await api.order(school, ordering.tags.map(row => row.id), ordering.revision)
            if (!active()) return
            setOrdering(undefined)
            await refresh(active, '标签排序已保存')
          })}>保存排序</Button></Space>
      </Flex>
      <ol className="home-menu-sort-list">{ordering.tags.map((row, index) => <li key={row.id} draggable={!busy}
        onDragStart={() => { drag.current = row.id }} onDragEnd={() => { drag.current = undefined }}
        onDragOver={event => event.preventDefault()} onDrop={event => {
          event.preventDefault()
          moveTag(ordering.tags.findIndex(item => item.id === drag.current), index)
          drag.current = undefined
        }}><Flex align="center" justify="space-between" gap="small"><span>{row.name}</span><Space>
          <Button size="small" aria-label={`上移 ${row.name}`} disabled={busy || index === 0} onClick={() => moveTag(index, index - 1)}>上移</Button>
          <Button size="small" aria-label={`下移 ${row.name}`} disabled={busy || index === ordering.tags.length - 1} onClick={() => moveTag(index, index + 1)}>下移</Button>
        </Space></Flex></li>)}</ol>
    </>}
    <Drawer open={!!drawer} title={drawerTitle} size={480} destroyOnHidden keyboard={!busy} mask={{ closable: !busy }} closable={!busy}
      onClose={() => { if (!pending.current) setDrawer(undefined) }} footer={<div className="drawer-actions">
        <Button disabled={busy} onClick={() => setDrawer(undefined)}>{drawer?.kind === 'settings' && !access.settings ? '关闭' : '取消'}</Button>{drawerAction}
      </div>}>
      {drawerError && <Alert type="error" title={drawerError} />}
      {drawerContent}
    </Drawer>
    <Modal open={!!deleting} title={deleting ? `删除“${deleting.name}”？` : undefined} destroyOnHidden confirmLoading={busy}
      keyboard={!busy} mask={{ closable: !busy }} closable={!busy} cancelButtonProps={{ disabled: busy }}
      onCancel={() => { if (!pending.current) setDeleting(undefined) }} onOk={() => {
        if (!deleting || !access.remove) return
        void run(async active => {
          await api.remove(school, deleting.id, deleting.revision)
          if (!active()) return
          setDeleting(undefined)
          await refresh(active, '标签已删除')
        }, setDeleteError)
      }} okText="删除" okButtonProps={{ danger: true }} cancelText="取消">
      {deleteError && <Alert type="error" title={deleteError} />}
      <p>历史帖子标签保留，删除不会改写帖子。</p>
    </Modal>
  </section>
}
