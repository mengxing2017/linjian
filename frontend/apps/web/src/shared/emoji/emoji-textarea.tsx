import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Alert, Button, Input, Popover } from 'antd'
import type { TextAreaRef, TextAreaProps } from 'antd/es/input/TextArea'
import { insertEmoji, platformEmoji, type Segment } from '@linjian/emoji-data'
import { emojiApi } from '../../features/emoji/api'
import { EmojiText } from './emoji-text'

type Props = Omit<TextAreaProps, 'onChange' | 'maxLength' | 'value'> & {
  value?: string; onChange?: (value: string) => void; school: string; limit: number
}
export function EmojiTextarea({ value = '', onChange, school, limit, disabled, ...props }: Props) {
  const input = useRef<TextAreaRef>(null)
  const selection = useRef({ start: value.length, end: value.length })
  const composing = useRef(false)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState(false)
  const [parts, setParts] = useState<Segment[]>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!preview) return
    const controller = new AbortController()
    setParts(undefined); setError(''); setLoading(true)
    const timer = setTimeout(() => {
      void emojiApi.preview(school, value, controller.signal).then(result => { if (!controller.signal.aborted) setParts(result) })
        .catch(() => { if (!controller.signal.aborted) setError('预览暂不可用，正文已保留') })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [preview, school, value])
  function capture(target: HTMLTextAreaElement) { selection.current = { start: target.selectionStart, end: target.selectionEnd } }
  function insert(unicode: string) {
    if (disabled || composing.current) return
    const result = insertEmoji(value, unicode, selection.current.start, selection.current.end, limit)
    if (!result) { setError(`最多 ${limit} 字，无法插入该表情`); return }
    onChange?.(result.text)
    selection.current = { start: result.cursor, end: result.cursor }
    setOpen(false); setError('')
    requestAnimationFrame(() => { const target = input.current?.resizableTextArea?.textArea; target?.focus(); target?.setSelectionRange(result.cursor, result.cursor) })
  }
  const over = Array.from(value.trim()).length > limit
  return <div className="platform-emoji-editor">
    <Input.TextArea {...props} ref={input} value={value} disabled={disabled} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => { capture(event.target); onChange?.(event.target.value) }}
      onSelect={event => capture(event.currentTarget)} onBlur={event => { capture(event.target); props.onBlur?.(event) }}
      onCompositionStart={() => { composing.current = true }} onCompositionEnd={event => { composing.current = false; capture(event.currentTarget) }}
      onKeyDown={event => { if (composing.current && event.key === 'Enter') event.stopPropagation(); props.onKeyDown?.(event) }} />
    <div className="platform-emoji-toolbar">
      <Popover open={open && !disabled} onOpenChange={setOpen} trigger="click" title="常用表情" content={<div><div className="platform-emoji-grid">{platformEmoji.map(item => <button key={item.id} type="button" aria-label={item.label} title={item.label} onMouseDown={event => event.preventDefault()} onClick={() => insert(item.unicode)}><EmojiText text={item.unicode} /></button>)}</div><small><a href="/api/v1/emoji/NOTICE" target="_blank" rel="noreferrer">Twemoji · CC BY 4.0 / Emojibase · MIT</a></small></div>}>
        <Button htmlType="button" disabled={disabled} aria-label="选择表情" onMouseDown={event => event.preventDefault()}>表情</Button>
      </Popover>
      <Button htmlType="button" disabled={disabled} onClick={() => setPreview(!preview)}>{preview ? '收起预览' : '预览效果'}</Button>
      <span className={over ? 'platform-emoji-error' : ''}>{Array.from(value.trim()).length}/{limit}</span>
    </div>
    {(over || error) && <Alert type="warning" title={over ? `最多 ${limit} 字，请删减后提交` : error} />}
    {preview && <div className="platform-emoji-preview" aria-label="发布效果预览">{loading ? '正在预览…' : parts ? <EmojiText text="" segments={parts} /> : error || '暂无预览'}</div>}
  </div>
}
