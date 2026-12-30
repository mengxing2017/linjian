import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Image, Modal } from 'antd'
import { workspace } from './api'

export function ReviewImage({ school, source, index, report, attachmentLabel = '帖子附件', editor = false }: {
  school: string
  source: string
  index: number
  attachmentLabel?: string
  editor?: boolean
  report?: (index: number, ready: boolean) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false), [original, setOriginal] = useState('')
  const [originalFailed, setOriginalFailed] = useState(false), [originalAttempt, setOriginalAttempt] = useState(0)
  const prefix = `/api/v1/schools/${school}/media/`
  const id = source.startsWith(prefix) ? source.slice(prefix.length) : ''
  const variant = report ? undefined : 'feed'
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver !== 'function') { setNear(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect() }
    }, { rootMargin: '300px' })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  const query = useQuery({
    queryKey: ['linjian', 'review-image', variant ?? 'original', school, source, attempt], enabled: near,
    queryFn: ({ signal }) => {
      if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('附件地址不属于当前学校')
      return variant ? workspace.reviewImage(school, id, signal, variant) : workspace.reviewImage(school, id, signal)
    }, retry: false, refetchOnWindowFocus: false,
  })
  useEffect(() => {
    report?.(index, false)
    setFailed(false)
    if (!query.data) { setUrl(''); return }
    const object = URL.createObjectURL(new Blob([query.data]))
    setUrl(object)
    return () => URL.revokeObjectURL(object)
  }, [query.data, index, report])
  useEffect(() => {
    setOriginal('')
    setOriginalFailed(false)
    if (!open || !variant || !/^[\da-f-]{36}$/i.test(id)) return
    const controller = new AbortController()
    let object = ''
    void workspace.reviewImage(school, id, controller.signal).then(bytes => {
      if (controller.signal.aborted) return
      object = URL.createObjectURL(new Blob([bytes]))
      setOriginal(object)
    }).catch(() => { if (!controller.signal.aborted) setOriginalFailed(true) })
    return () => { controller.abort(); if (object) URL.revokeObjectURL(object) }
  }, [id, open, school, originalAttempt, variant])
  const label = `${attachmentLabel} ${index + 1}`
  const broken = !!query.error || failed
  function retry() { report?.(index, false); setAttempt(value => value + 1) }
  return <div ref={root} className={editor ? 'post-gallery-image' : undefined} style={editor ? undefined : { minHeight: 56 }}>
    {url && !broken ? <Button type="text" className={editor ? 'post-gallery-preview' : undefined} style={editor ? undefined : { height: 'auto', padding: 0 }}
      aria-label={editor ? `查看图片 ${index + 1}` : `查看${label}`} onClick={() => setOpen(true)}>
      <Image src={url} alt={label} width={editor ? undefined : 140} preview={false} onLoad={() => report?.(index, true)}
        onError={() => { setFailed(true); report?.(index, false) }} />
    </Button> : editor ? <div className="post-gallery-placeholder" role="status">{broken ? '图片读取失败' : '图片加载中…'}
      {broken && <Button size="small" onClick={retry}>重试图片 {index + 1}</Button>}
    </div> : broken ? <><Alert type="error" title={`附件 ${index + 1} 读取失败，请重试`} /><Button onClick={retry}>重试附件 {index + 1}</Button></> : null}
    {open && <Modal title={label} open onCancel={() => setOpen(false)} footer={null} width={760} centered>
      <Image key={original || url} src={original || url} alt={`${label}原图`} preview={false} style={{ maxHeight: '65vh', maxWidth: '100%', objectFit: 'contain' }}
        onError={() => { if (original) { setOriginal(''); setOriginalFailed(true) } }} />
      {variant && !original && <div role="status">{originalFailed ? '原图读取失败' : '正在加载原图…'}</div>}
      {originalFailed && <Button onClick={() => setOriginalAttempt(value => value + 1)}>重试原图</Button>}
    </Modal>}
  </div>
}
