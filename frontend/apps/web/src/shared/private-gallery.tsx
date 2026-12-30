import { useEffect, useRef, useState } from 'react'
import { Button, Image, Modal, Space } from 'antd'
import { ImageThumbnail } from './image-thumbnail'

type GallerySession = { controller: AbortController; owned: string[] }
type GalleryProps = {
  sources: string[]
  load: (source: string, signal: AbortSignal, variant?: 'feed') => Promise<ArrayBuffer>
  compact?: boolean
  label?: string
  scope?: string
  showCount?: boolean
}
export function PrivateGallery(props: GalleryProps) {
  return <Gallery key={JSON.stringify([props.scope, props.sources, props.compact])} {...props} />
}
function Gallery({ sources, load, compact = false, label = '帖子图片', showCount = true }: GalleryProps) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [index, setIndex] = useState<number>()
  const [original, setOriginal] = useState<{ source: string; url: string }>()
  const [originalError, setOriginalError] = useState(false)
  const [originalAttempt, setOriginalAttempt] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const session = useRef<GallerySession | undefined>(undefined)
  const loader = useRef(load)
  loader.current = load
  const key = JSON.stringify(sources)
  useEffect(() => {
    const active: GallerySession = { controller: new AbortController(), owned: [] }
    session.current = active
    setUrls({})
    setFailed(false)
    setIndex(undefined)
    const selected: string[] = JSON.parse(key)
    const download = async () => {
      for (const source of compact ? selected.slice(0, 1) : selected) {
        if (active.controller.signal.aborted) return
        try {
          const bytes = await loader.current(source, active.controller.signal, 'feed')
          if (active.controller.signal.aborted) return
          const url = URL.createObjectURL(new Blob([bytes]))
          active.owned.push(url)
          setUrls(current => ({ ...current, [source]: url }))
        } catch {
          if (!active.controller.signal.aborted) setFailed(true)
        }
      }
    }
    let observer: IntersectionObserver | undefined
    if (typeof IntersectionObserver === 'function' && root.current) {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); void download() }
      }, { rootMargin: '300px' })
      observer.observe(root.current)
    } else void download()
    return () => {
      observer?.disconnect()
      active.controller.abort()
      active.owned.forEach(url => URL.revokeObjectURL(url))
    }
  }, [key, attempt, compact])
  const selectedSource = index === undefined ? undefined : sources[index]
  useEffect(() => {
    setOriginal(undefined)
    setOriginalError(false)
    if (!selectedSource) return
    const controller = new AbortController()
    let url = ''
    void loader.current(selectedSource, controller.signal).then(bytes => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(new Blob([bytes]))
      setOriginal({ source: selectedSource, url })
    }).catch(() => { if (!controller.signal.aborted) setOriginalError(true) })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [selectedSource, originalAttempt])
  function open(next: number) {
    if (!session.current || session.current.controller.signal.aborted) return
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setIndex(next)
  }
  if (!sources.length) return <>—</>
  const originalUrl = original?.source === selectedSource ? original?.url : undefined
  const source = originalUrl ?? (selectedSource ? urls[selectedSource] : undefined)
  return <>
    {compact ? <div ref={root} className="table-image-gallery">
      <ImageThumbnail src={urls[sources[0]!]} label={label} failed={failed}
        onOpen={() => open(0)} onRetry={() => setAttempt(value => value + 1)} />
      {showCount && <Button type="link" aria-label={`查看${label}，共 ${sources.length} 张`} onClick={() => open(0)}>共 {sources.length} 张</Button>}
    </div> :
    <div ref={root}>
        <div className="private-gallery-grid" style={{ gridTemplateColumns: `repeat(${sources.length === 1 ? 1 : 3}, minmax(0, 1fr))`, maxWidth: sources.length === 1 ? 360 : 540 }}>
          {sources.map((source, index) => <div key={source} className="private-gallery-slot">
            {urls[source] ? <Button type="text" aria-label={`预览${label} ${index + 1}`} className="private-gallery-trigger" onClick={() => open(index)}><Image preview={false} src={urls[source]} alt={`${label} ${index + 1}`} width="100%" height="100%" styles={{ image: { width: '100%', height: '100%', objectFit: 'cover' } }} onError={() => { setUrls(value => { const next = { ...value }; delete next[source]; return next }); setFailed(true) }} /></Button> : <span className="private-gallery-placeholder">{failed ? '图片读取失败' : '图片加载中…'}</span>}
          </div>)}
        </div>
        <div className="private-gallery-status" aria-live="polite">
          {failed && <Button size="small" onClick={() => setAttempt(value => value + 1)}>图片读取失败，重试图片</Button>}
        </div>
    </div>}
    <Modal open={index !== undefined} title={label} onCancel={() => setIndex(undefined)} centered destroyOnHidden footer={null} width={760}
      afterOpenChange={open => { if (!open && trigger.current?.isConnected) trigger.current.focus() }}>
      {index !== undefined && <Space orientation="vertical" style={{ width: '100%' }}>
        <div style={{ textAlign: 'center' }}>
          {source && <Image key={source} src={source} alt={`${label}原图 ${index + 1}`} preview={false} style={{ maxHeight: '65vh', maxWidth: '100%', objectFit: 'contain' }}
            onError={() => { if (originalUrl) { setOriginal(undefined); setOriginalError(true) } }} />}
          {!originalUrl && <div role="status">{originalError ? '原图读取失败' : '正在加载原图…'}</div>}
          {originalError && <Button onClick={() => setOriginalAttempt(value => value + 1)}>重试原图</Button>}
        </div>
        <Space>
          <Button disabled={index === 0} onClick={() => setIndex(index - 1)}>上一张</Button>
          <span>{index + 1} / {sources.length}</span>
          <Button disabled={index === sources.length - 1} onClick={() => setIndex(index + 1)}>下一张</Button>
        </Space>
      </Space>}
    </Modal>
  </>
}
