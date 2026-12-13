import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Skeleton, Switch } from 'antd'
import { EyeOutlined } from '@ant-design/icons'
import { operationsApi as api, product, type CustomerConfig, type CustomerInput } from './api'
import { CustomerContactsGrid, CustomerPreview, contactSlots, type ContactSlot } from './customer-contacts-view'
import { MediaPicker } from './media-picker'
import { contactQrHint } from './contact-qr-policy'
import { notifySuccess } from '../../../shared/notify'
import { useDialogs } from '../../../shared/use-dialogs'
import './customer.css'

function toInput({ revision, enabled, service_asset_id, join_asset_id, business_asset_id, fallback_asset_id, note }: CustomerConfig): CustomerInput {
  return { revision, enabled, service_asset_id, join_asset_id, business_asset_id, fallback_asset_id, note }
}

export function CustomerConfiguration() {
  const query = useQuery({ queryKey: ['linjian', 'customer-config'], queryFn: api.customer, refetchOnWindowFocus: false, refetchOnReconnect: false })
  if (!query.data) return <section aria-label="客户配置">
    {query.isFetching ? <div aria-busy="true" aria-label="正在读取客户配置"><Skeleton active /></div> : query.error &&
      <Alert type="error" title={query.error.message} action={<Button onClick={() => void query.refetch()}>重试读取配置</Button>} />}
  </section>
  return <CustomerForm key={query.data.revision} initial={query.data} read={async () => (await query.refetch({ throwOnError: true })).data!} />
}

function CustomerForm({ initial, read }: { initial: CustomerConfig; read: () => Promise<CustomerConfig> }) {
  const { confirm, contextHolder } = useDialogs()
  const [form, setForm] = useState(() => toInput(initial))
  const [busy, setBusy] = useState<'saving' | 'reading' | null>(null)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [written, setWritten] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [editor, setEditor] = useState<{ slot: ContactSlot; candidate: string | null }>()
  const [preview, setPreview] = useState(false)
  const actionLock = useRef(false)
  const pickerBusy = useRef(false)
  const saveStatus = useRef<HTMLSpanElement>(null)
  const changed = form.enabled !== initial.enabled || form.note !== initial.note || contactSlots.some(({ key }) => form[key] !== initial[key])
  const locked = !!busy || written || conflict

  function change(values: Partial<CustomerInput>) {
    setForm(current => ({ ...current, ...values }))
    setError('')
  }

  async function discard() {
    if (actionLock.current || locked || !changed || editor) return
    actionLock.current = true
    try {
      if (!await confirm('放弃未保存的修改，恢复上次保存的配置？')) return
      setForm(toInput(initial))
      setError('')
      saveStatus.current?.focus()
    } finally { actionLock.current = false }
  }

  async function reload() {
    if (actionLock.current) return
    actionLock.current = true
    try {
      if (!written && !await confirm('重新加载将放弃当前未保存修改，是否继续？')) return
      setBusy('reading')
      setError('')
      setForm(toInput(await read()))
      setConflict(false)
      setWritten(false)
    } catch {
      setError(written ? '配置已保存，读取最新配置失败，请重试读取' : '读取最新配置失败，请重试')
    } finally {
      setBusy(null)
      actionLock.current = false
    }
  }

  async function save() {
    if (actionLock.current || locked || pickerBusy.current || !changed || editor) return
    actionLock.current = true
    setBusy('saving')
    setError('')
    try {
      for (const { key, label } of contactSlots) {
        const id = form[key]
        if (!id || (!form.enabled && id === initial[key])) continue
        try { await product.artwork.prepareContactQr(id) }
        catch (cause) {
          setError(`${label}：${cause instanceof Error ? cause.message : '二维码校验失败'}`)
          return
        }
      }
      await api.saveCustomer(form)
      setWritten(true)
      notifySuccess('客户配置已保存')
      try {
        setForm(toInput(await read()))
        setWritten(false)
      } catch { setError('配置已保存，读取最新配置失败，请重试读取') }
    } catch (cause) {
      if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) {
        setConflict(true)
        setError('配置已被其他管理员更新，请重新加载后编辑')
      } else setError(cause instanceof Error ? cause.message : '保存失败')
    } finally {
      setBusy(null)
      actionLock.current = false
    }
  }

  function closeEditor() {
    if (!pickerBusy.current) setEditor(undefined)
  }

  function applyEditor() {
    if (!editor || pickerBusy.current || locked) return
    change({ [editor.slot.key]: editor.candidate })
    closeEditor()
  }

  const status = busy === 'saving' ? '保存中…' : busy === 'reading' ? '读取中…' : written ? '配置已保存' : conflict ? '配置已更新，请重新加载' : changed ? '有未保存修改' : '未修改'

  return <section className="operation-customer" aria-label="客户配置">
    {contextHolder}
    <div className="operation-customer-toolbar">
      <p>管理小程序「我的」和「个人信息」中的联系入口。</p>
      <Button icon={<EyeOutlined aria-hidden="true" />} disabled={!!busy} onClick={() => setPreview(true)}>预览小程序</Button>
    </div>
    <div className="operation-customer-panel operation-customer-visibility">
      <div><h2 id="customer-visibility">小程序联系入口</h2><p>统一控制三个联系入口；隐藏不影响投诉反馈和资料编辑。</p></div>
      <Switch aria-labelledby="customer-visibility" disabled={locked} checked={form.enabled} checkedChildren="显示" unCheckedChildren="隐藏" onChange={enabled => change({ enabled })} />
    </div>
    <CustomerContactsGrid form={form} disabled={locked} onEdit={slot => setEditor({ slot, candidate: form[slot.key] })} />
    <div className="operation-customer-panel">
      <label className="operation-customer-heading" htmlFor="customer-note">用户提示文案</label>
      <p id="customer-note-hint">三个入口共享，显示在小程序联系弹窗内。</p>
      <Input.TextArea id="customer-note" aria-describedby="customer-note-hint" value={form.note} disabled={locked} maxLength={255} showCount rows={2} placeholder="添加客服微信后，请备注来意" onChange={event => change({ note: event.target.value })} />
    </div>
    <details className="operation-customer-guide"><summary>二维码规格与历史素材校验</summary><p>{contactQrHint} 开启展示时会重新验证已引用素材；关闭时无需替换未修改的历史素材。</p></details>
    <div className="form-actions form-actions-sticky operation-customer-actions">
      {error && <Alert type="error" title={error} />}
      <div className="operation-customer-toolbar">
        <span ref={saveStatus} tabIndex={-1} role="status">{status}</span>
        <div className="operation-customer-buttons">
          {conflict || written ? <Button disabled={!!busy} onClick={() => void reload()}>{written ? '重试读取最新配置' : '重新加载配置'}</Button>
            : <Button disabled={locked || !changed || uploading} onClick={() => void discard()}>放弃修改</Button>}
          <Button type="primary" disabled={locked || !changed || uploading} loading={busy === 'saving'} onClick={() => void save()}>保存配置</Button>
        </div>
      </div>
    </div>
    <Modal open={!!editor} title={editor && (editor.slot.key === 'fallback_asset_id' ? '配置通用兜底码' : `配置${editor.slot.label}专属码`)} destroyOnHidden
      mask={{ closable: false }} keyboard={!uploading} closable={!uploading} focusable={{ focusTriggerAfterClose: true }}
      onCancel={closeEditor} onOk={applyEditor} okText="应用到草稿" cancelText="取消"
      okButtonProps={{ disabled: !editor || uploading || editor.candidate === form[editor.slot.key] }} cancelButtonProps={{ disabled: uploading }}>
      {editor && <div className="operation-customer-editor">
        <MediaPicker key={editor.slot.key} contactQr value={editor.candidate} label={`${editor.slot.label}二维码`}
          onBusyChange={value => { pickerBusy.current = value; setUploading(value) }}
          onChange={candidate => setEditor(current => current ? { ...current, candidate } : undefined)} />
        {editor.candidate && <Button danger disabled={uploading} onClick={() => setEditor({ ...editor, candidate: null })}>移除二维码</Button>}
        <p>应用只更新页面草稿，保存配置后才对小程序生效。</p>
      </div>}
    </Modal>
    <CustomerPreview open={preview} form={form} draft={!written && changed} onClose={() => setPreview(false)} />
  </section>
}
