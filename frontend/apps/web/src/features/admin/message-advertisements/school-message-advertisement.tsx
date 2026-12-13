import { formatAdminDateTime } from '../../../shared/format-date'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Drawer, Dropdown, Flex, Modal, Spin, Tabs, Tag, Typography } from 'antd'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { notifySuccess } from '../../../shared/notify'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { AdvertisementEditor } from './advertisement-editor'
import { AdvertisementHistory } from './advertisement-history'
import { AdvertisementUsage } from './advertisement-usage'
import { messageAdvertisements, advertisementContentError, advertisementStatusLabels, normalizeAdvertisement, type MessageAdvertisement } from './api'

type EditorSession = { configId?: string; original: string; content: string; title: string }

export function SchoolMessageAdvertisement({ school, canManage }: { school: string; canManage: boolean }) {
  return <SchoolAdvertisementWorkspace key={school} school={school} canManage={canManage} />
}

function SchoolAdvertisementWorkspace({ school, canManage }: { school: string; canManage: boolean }) {
  const capture = useOperationScope(school)
  const request = useRef<AbortController | null>(null)
  const locked = useRef(false)
  const [tab, setTab] = useState('copy')
  const [config, setConfig] = useState<MessageAdvertisement | null>()
  const [editor, setEditor] = useState<EditorSession | null>(null)
  const [refreshing, setRefreshing] = useState(true)
  const [busy, setBusy] = useState(false)
  const [readError, setReadError] = useState('')
  const [writeError, setWriteError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [reviewedLatest, setReviewedLatest] = useState(false)
  const [dialogs, contextHolder] = Modal.useModal()
  const setDirty = useUnsavedChanges()
  const unsaved = canManage && editor !== null && editor.content !== editor.original
  useEffect(() => {
    setDirty(unsaved)
    return () => setDirty(false)
  }, [unsaved, setDirty])

  const load = useCallback(async () => {
    if (locked.current || request.current) return
    const controller = new AbortController()
    request.current = controller
    setRefreshing(true)
    setReadError('')
    try {
      const result = await messageAdvertisements.current(school, controller.signal)
      if (controller.signal.aborted) return
      setConfig(result)
      setConflict(false)
      setWriteError('')
    } catch (failure) {
      if (!controller.signal.aborted) setReadError(String(failure))
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setRefreshing(false)
      }
    }
  }, [school])

  useEffect(() => {
    void load()
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [load])

  async function run(action: () => Promise<MessageAdvertisement>, success: string) {
    if (!canManage || locked.current || request.current || conflict || readError || config === undefined) return
    const active = capture()
    if (!active()) return
    locked.current = true
    setBusy(true)
    setWriteError('')
    try {
      const result = await action()
      if (!active()) return
      setConfig(result.deleted_at ? null : result)
      setEditor(null)
      notifySuccess(success)
    } catch (failure) {
      if (!active()) return
      setWriteError(String(failure))
      setConflict(Boolean(failure && typeof failure === 'object' && 'status' in failure && failure.status === 409))
    } finally {
      if (active()) {
        locked.current = false
        setBusy(false)
      }
    }
  }

  const current = config?.current_revision
  const candidate = config?.candidate
  const pending = candidate?.status === 'pending'
  const savedText = candidate?.content ?? current?.content ?? ''
  const disabled = busy || refreshing || conflict || Boolean(readError) || config === undefined
  const editTitle = candidate ? '编辑草稿' : current ? '编辑文案' : '新建文案'
  const replaced = editor !== null && editor.configId !== config?.id
  const editorOpen = canManage && editor !== null
  const normalized = normalizeAdvertisement(editor?.content ?? '')

  function leaveEditor(next?: () => void) {
    if (locked.current) return
    const leave = () => {
      setEditor(null)
      setReviewedLatest(false)
      if (!conflict) setWriteError('')
      next?.()
    }
    if (unsaved) dialogs.confirm({
      title: '放弃未保存的修改？', content: '关闭后，本次未保存的文案将丢失。',
      okText: '放弃修改', cancelText: '继续编辑', onOk: leave,
    })
    else leave()
  }

  function changeTab(next: string) {
    const change = () => {
      setTab(next)
      if (next === 'usage') void load()
    }
    if (editorOpen) leaveEditor(change)
    else if (!locked.current) change()
  }

  function confirmRemoval(configuration: MessageAdvertisement) {
    dialogs.confirm({
      title: '删除本校广告？',
      content: '这会删除当前广告配置及未结束的候选，仅影响之后新冻结的来源消息。已冻结或已受理消息不会撤回。',
      okText: '确认删除', cancelText: '取消', okButtonProps: { danger: true },
      onOk: () => run(() => messageAdvertisements.remove(school, configuration), '广告已删除'),
    })
  }

  function reloadForReview() {
    setReviewedLatest(true)
    void load()
  }

  const readFailure = readError && <Alert type="error" title={`读取当前广告失败：${readError}`} />
  const writeFailure = <>
    {writeError && <Alert type="error" title={writeError} />}
    {conflict && <Alert type="warning" title={editorOpen
      ? '数据已变化，当前文案已保留。请重新加载并核对，再手动保存或提交。'
      : '数据已变化。请重新加载并核对后，再手动操作。'} />}
  </>
  return <>
    {contextHolder}
    <Card>
      <Typography.Paragraph type="secondary">在来源推送消息末尾追加文案。新增或修改须经平台审核。时间均为北京时间。</Typography.Paragraph>
      <Tabs activeKey={tab} onChange={changeTab} destroyOnHidden items={[
        { key: 'copy', label: '文案管理', children: <Flex vertical gap={16}>
          {!editorOpen && <>{readFailure}{writeFailure}</>}
          {!editorOpen && <Flex justify="end">
            <Button disabled={busy || refreshing} onClick={() => void load()}>{conflict ? '重新加载并核对' : readError ? '重试读取广告' : '刷新文案'}</Button>
          </Flex>}
          {config === undefined ? refreshing && <Spin /> : <>
            <Card size="small">
              <Flex align="center" justify="space-between" gap={8} wrap>
                <Flex align="center" gap={8} wrap><Typography.Text strong>当前使用文案</Typography.Text>{current && <Tag color="green">v{current.number} · 使用中</Tag>}</Flex>
                {canManage && config && <Dropdown trigger={['click']} disabled={disabled} menu={{
                  items: [{ key: 'delete', label: '删除本校广告', danger: true }], onClick: () => confirmRemoval(config),
                }}><Button aria-label="更多操作" disabled={disabled}>更多</Button></Dropdown>}
              </Flex>
              <Typography.Paragraph style={copyStyle}>{current?.content ?? '暂无已通过广告，原消息正常推送'}</Typography.Paragraph>
              {current?.decision && <Typography.Text type="secondary">通过时间：{formatAdminDateTime(current.decision.reviewed_at)}</Typography.Text>}
            </Card>
            <Card size="small">
              <Flex align="center" justify="space-between" gap={8} wrap>
                <Flex align="center" gap={8} wrap><Typography.Text strong>候选文案</Typography.Text>{candidate && <Tag color={pending ? 'gold' : undefined}>v{candidate.number} · {advertisementStatusLabels[candidate.status]}</Tag>}</Flex>
                {canManage && <Flex gap={8} wrap>
                  {!pending && <Button type={candidate ? 'default' : 'primary'} disabled={disabled} onClick={() => {
                    setWriteError('')
                    setEditor({ configId: config?.id, title: editTitle, original: savedText, content: savedText })
                  }}>{editTitle}</Button>}
                  {config && candidate && <Button disabled={disabled} onClick={() => void run(() => messageAdvertisements.withdraw(school, config, candidate), '候选文案已撤回')}>撤回候选</Button>}
                  {config && candidate?.status === 'draft' && <Button type="primary" disabled={disabled} onClick={() => void run(() => messageAdvertisements.submit(school, config, candidate), '广告已提交平台审核')}>提交平台审核</Button>}
                </Flex>}
              </Flex>
              <Typography.Paragraph style={copyStyle}>{candidate?.content ?? '暂无候选文案。'}</Typography.Paragraph>
              <Typography.Text type="secondary">{candidate
                ? `${pending ? `审核期间，${candidate.submitted_at ? `提交时间：${formatAdminDateTime(candidate.submitted_at)}。` : ''}` : '草稿尚未生效。'}${current ? `消息继续使用已通过的 v${current.number}。` : '消息暂不追加广告。'}`
                : '新增或修改需先保存草稿，再提交平台审核。审核结果可在「修订与审核」查看。'}</Typography.Text>
            </Card>
          </>}
        </Flex> },
        { key: 'history', label: '修订与审核', children: config ? <AdvertisementHistory key={`${config.id}:${config.version}`} school={school} advertisement={config.id} />
          : config === null ? <Alert type="info" title="暂无当前广告配置，无法查看修订历史" />
            : refreshing ? <Spin /> : <Flex vertical gap={12}>{readFailure}<Button onClick={() => void load()}>重试读取广告</Button></Flex> },
        { key: 'usage', label: '最近采用', children: <AdvertisementUsage config={config} refreshing={refreshing} error={readError} onRefresh={() => void load()} /> },
      ]} />
    </Card>
    <Drawer title={editor?.title ?? '编辑文案'} size="min(480px, 100vw)" open={editorOpen} destroyOnHidden onClose={() => leaveEditor()}
      mask={{ closable: false }} footer={<Flex gap={8} justify="end" wrap>
        <Button autoInsertSpace={false} disabled={busy} onClick={() => leaveEditor()}>取消</Button>
        <Button type="primary" loading={busy} disabled={disabled || !editor || replaced || pending || normalized === savedText || !!advertisementContentError(normalized)}
          onClick={() => { if (!replaced && !pending) void run(() => config ? messageAdvertisements.saveDraft(school, config, normalized) : messageAdvertisements.create(school, normalized), '广告草稿已保存') }}>保存草稿</Button>
      </Flex>}>
      {editor && <Flex vertical gap={12}>
        {readFailure}{writeFailure}
        {replaced && <Alert type="warning" title="广告配置已更换或删除。本次输入仅供复制，不能保存到新配置。" />}
        {!replaced && pending && <Alert type="info" title="最新候选已进入审核，本次输入仅供复制。" />}
        {(conflict || readError) && <Button disabled={refreshing || busy} onClick={reloadForReview}>重新加载并核对</Button>}
        {reviewedLatest && !conflict && !readError && !refreshing && !replaced && <Alert type="info" title="已重新加载，请核对最新版本后手动操作。"
          description={savedText ? `当前保存的文案：${savedText}` : '服务端当前没有保存的文案。'} />}
        <AdvertisementEditor content={editor.content} readOnly={disabled || replaced || pending} onChange={content => setEditor(previous => previous && { ...previous, content })} />
      </Flex>}
    </Drawer>
  </>
}

const copyStyle = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginBlock: '12px 6px' } as const
