import { useState } from 'react'
import { Alert, Button, Modal, Radio, Tag } from 'antd'
import { ApartmentOutlined, CustomerServiceOutlined, PictureOutlined, ShopOutlined } from '@ant-design/icons'
import type { CustomerInput } from './api'

const entries = [
  { key: 'service_asset_id', label: '平台客服', description: '账号、功能使用及问题反馈咨询', Icon: CustomerServiceOutlined },
  { key: 'join_asset_id', label: '我要加盟', description: '校园合作与加盟咨询', Icon: ApartmentOutlined },
  { key: 'business_asset_id', label: '商务合作', description: '品牌推广与商务合作咨询', Icon: ShopOutlined },
] as const
export const contactSlots = [...entries, { key: 'fallback_asset_id', label: '通用兜底码', Icon: PictureOutlined }] as const
export type ContactSlot = typeof contactSlots[number]
type Entry = typeof entries[number]

function contactSource(form: CustomerInput, entry: Entry) {
  return form[entry.key] ? 'dedicated' : form.fallback_asset_id ? 'fallback' : 'unavailable'
}

function QrImage({ id, label }: { id: string; label: string }) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading')
  return <div className="operation-customer-asset" aria-busy={status === 'loading'}>
    {status !== 'error' && <img className={status === 'loading' ? 'operation-customer-image-loading' : undefined} src={`/api/v1/platform/resource-artwork/${encodeURIComponent(id)}`} alt={`${label}图片`}
      onLoad={() => setStatus('loaded')} onError={() => setStatus('error')} />}
    {status !== 'loaded' && <span role="status">{status === 'loading' ? '图片加载中…' : '图片加载失败'}</span>}
  </div>
}

export function CustomerContactsGrid({ form, disabled, onEdit }: { form: CustomerInput; disabled: boolean; onEdit: (slot: ContactSlot) => void }) {
  const missing = entries.filter(entry => contactSource(form, entry) === 'unavailable').map(entry => entry.label)
  const withoutDedicated = entries.filter(entry => contactSource(form, entry) !== 'dedicated').map(entry => entry.label)
  const dedicated = entries.map(entry => form[entry.key]).filter(Boolean)
  return <section className="operation-customer-panel" aria-labelledby="customer-contacts-title">
    <div className="operation-customer-toolbar">
      <div><h2 id="customer-contacts-title">联系二维码</h2><p>三个入口优先使用专属码，未设置时使用通用兜底码。</p></div>
      <Tag color="success">{entries.length - missing.length} / {entries.length} 有联系方式</Tag>
    </div>
    <ul className="operation-contact-grid">
      {contactSlots.map(slot => {
        const { key, label, Icon } = slot
        const id = form[key]
        const fallback = key === 'fallback_asset_id'
        const source = !fallback && contactSource(form, slot)
        const description = !fallback ? slot.description : withoutDedicated.length === 0 ? '三个入口均有专属码，暂不使用。'
          : `${withoutDedicated.join('、')}${id ? '使用此二维码。' : '未设专属码，可使用通用码。'}`
        const action = `${id ? '更换' : '设置'}${fallback ? '兜底码' : '专属码'}`
        return <li key={key} className={`operation-customer-slot${fallback ? ' is-fallback' : ''}`}>
          <div className="operation-customer-slot-head"><span className="operation-customer-icon"><Icon aria-hidden="true" /></span><div><h3>{label}</h3><p>{description}</p></div></div>
          {id ? <QrImage key={id} id={id} label={label} /> : <div className="operation-customer-asset is-empty">
            <PictureOutlined aria-hidden="true" /><span>{fallback ? '尚未设置兜底码' : source === 'fallback' ? '未设置专属码 · 使用兜底' : '尚未设置专属码'}</span>
          </div>}
          <div className="operation-customer-slot-actions">
            <Tag color={id ? 'success' : source === 'fallback' ? 'processing' : undefined}>{id ? (fallback ? '已配置' : '专属码') : source === 'fallback' ? '通用兜底' : '未配置'}</Tag>
            <Button size="small" aria-label={`${label}：${action}`} disabled={disabled} onClick={() => onEdit(slot)}>{action}</Button>
          </div>
        </li>
      })}
    </ul>
    {form.enabled && missing.length > 0 && <Alert type="warning" title={`${missing.join('、')}暂无二维码，仍可保存配置。`} />}
    {dedicated.length > new Set(dedicated).size && <Alert type="info" title="多个入口引用同一专属素材，请确认咨询用途。" />}
  </section>
}

export function CustomerPreview({ open, form, draft, onClose }: { open: boolean; form: CustomerInput; draft: boolean; onClose: () => void }) {
  const [selected, setSelected] = useState<Entry['key']>(entries[0].key)
  const entry = entries.find(item => item.key === selected) ?? entries[0]
  const source = contactSource(form, entry)
  const id = form[entry.key] ?? form.fallback_asset_id
  return <Modal title="小程序展示预览" open={open} destroyOnHidden focusable={{ focusTriggerAfterClose: true }} onCancel={onClose} footer={<Button onClick={onClose}>关闭预览</Button>}>
    <div className="operation-customer-preview">
      <p>{draft ? '草稿预览 · 尚未对小程序用户生效' : '已保存配置示意 · 不代表小程序已刷新'}</p>
      {!form.enabled ? <Alert type="info" title="联系入口已隐藏" description="用户不会看到这三个入口。" /> : <>
        <Radio.Group aria-label="选择预览入口" value={selected} onChange={event => setSelected(event.target.value)} optionType="button" options={entries.map(({ key, label }) => ({ value: key, label }))} />
        <div className="operation-customer-panel operation-customer-preview-contact">
          <h3>{entry.label}</h3><p>{entry.description}</p>
          {id ? <QrImage key={id} id={id} label={entry.label} /> : <Alert type="warning" title="暂无可查看的二维码" />}
          {source === 'dedicated' && <p>{entry.label}专用联系方式</p>}
          {source === 'fallback' && <p>当前使用平台统一联系方式，添加后请备注：{entry.label}</p>}
          {!!form.note.trim() && <p className="operation-customer-preview-note">{form.note}</p>}
        </div>
      </>}
    </div>
  </Modal>
}
