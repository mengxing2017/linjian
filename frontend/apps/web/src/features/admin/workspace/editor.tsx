import { DatePicker } from '../../../shared/date-picker'
import dayjs from 'dayjs'
import { parseDate } from '../../../shared/format-date'
import { useId, useRef, useState } from 'react'
import { Button, ColorPicker, Form, Input, InputNumber, Select } from 'antd'
import { FormFeedback } from '../../../shared/form-feedback'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'

interface Field {
  name: string
  title: string
  type?: string
  options?: { value: string; label: string }[]
  optional?: boolean
  readOnly?: boolean
  value?: string | number
  wide?: boolean
}

export function Editor({
  fields,
  onSave,
  onSaved,
  success = '已保存',
  submit = '保存',
  columns = false,
}: {
  fields: Field[]
  onSave: (v: Record<string, string>) => Promise<unknown>
  onSaved?: () => Promise<unknown>
  success?: string
  submit?: string
  columns?: boolean
}) {
  const formName = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [written, setWritten] = useState(false)
  const pending = useRef(false)
  const capture = useOperationScope(formName)
  async function refresh() {
    if (!onSaved) return true
    const active = capture()
    return refreshAfterWrite(onSaved, () => { if (active()) setError(`${success}，后续刷新失败，请重试刷新`) })
  }
  async function retryRefresh() {
    if (pending.current) return
    const active = capture()
    pending.current = true; setBusy(true); setError('')
    try { if (await refresh() && active()) setWritten(false) }
    finally { pending.current = false; if (active()) setBusy(false) }
  }
  async function save(values: Record<string, string>) {
    if (pending.current || written) return
    const active = capture()
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await onSave(
        Object.fromEntries(fields.map((field) => [field.name, String(values[field.name] ?? '')])),
      )
      if (!active()) return
      setWritten(true)
      notifySuccess(success)
      if (await refresh() && active()) setWritten(false)
    } catch (error) {
      if (active()) setError(error instanceof Error ? error.message : '保存失败，请重试')
    } finally {
      pending.current = false
      if (active()) setBusy(false)
    }
  }
  return (
    <Form
      name={formName}
      layout="vertical"
      onFinish={save}
      className={columns ? 'business-form form-grid' : 'business-form'}
      disabled={busy || written}
      initialValues={Object.fromEntries(fields.map((field) => [field.name, field.value]))}
    >
      {fields.map((field) => (
        <Form.Item
          key={field.name}
          name={field.name}
          label={field.title}
          getValueProps={
            field.type === 'datetime'
              ? (value) => ({ value: parseDate(value) ? dayjs(parseDate(value)) : null })
              : undefined
          }
          getValueFromEvent={
            field.type === 'datetime'
              ? (date) => date?.toISOString() ?? ''
              : field.type === 'color'
                ? (color) => color.toHexString()
                : undefined
          }
          className={field.wide || field.type === 'textarea' ? 'form-wide' : undefined}
          rules={[{ required: !field.optional, message: `请填写${field.title}` }]}
        >
          {field.options ? (
            <Select placeholder="请选择" options={field.options} aria-label={field.title} style={{ width: '100%' }} popupMatchSelectWidth={false} />
          ) : field.type === 'datetime' ? (
            <DatePicker showTime format="YYYY/M/D HH:mm:ss" className="full-width" />
          ) : field.type === 'color' ? (
            <ColorPicker showText disabledAlpha />
          ) : field.type === 'number' ? (
            <InputNumber className="full-width" />
          ) : field.type === 'textarea' ? (
            <Input.TextArea readOnly={field.readOnly} rows={4} />
          ) : field.type === 'password' ? (
            <Input.Password readOnly={field.readOnly} />
          ) : (
            <Input readOnly={field.readOnly} type={field.type ?? 'text'} />
          )}
        </Form.Item>
      ))}
      <div className="form-actions form-actions-sticky">
        <FormFeedback
          feedback={error ? { type: written ? 'warning' : 'error', message: error } : null}
          action={written && onSaved ? <Button disabled={false} loading={busy} onClick={() => void retryRefresh()}>重试刷新</Button> : undefined}
        />
        <Button type="primary" htmlType="submit" loading={busy}>
          {busy ? '正在保存…' : submit}
        </Button>
      </div>
    </Form>
  )
}
