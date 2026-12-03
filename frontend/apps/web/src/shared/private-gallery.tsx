import { useEffect, useRef, useState } from 'react'
import { Button, Image } from 'antd'
import { ImageThumbnail } from './image-thumbnail'

type GallerySession = { controller: AbortController; owned: string[]; originals: Map<string, string> }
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
  const [originals, setOriginals] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState({ open: false, current: 0 })
  const [opening, setOpening] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const session = useRef<GallerySession | undefined>(undefined)
  const loader = useRef(load)
  loader.current = load
  const key = JSON.stringify(sources)
  useEffect(() => {
    const active: GallerySession = { controller: new AbortController(), owned: [], originals: new Map() }
    session.current = active
    setUrls({})
    setFailed(false)
    setOpening(false)
    setPreview({ open: false, current: 0 })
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
  async function open(index: number) {
    const active = session.current
    if (!active || active.controller.signal.aborted || opening) return
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpening(true)
    try {
      for (const source of [sources[index]!, ...sources]) {
        if (active.originals.has(source)) continue
        const bytes = await loader.current(source, active.controller.signal)
        if (active.controller.signal.aborted) return
        const url = URL.createObjectURL(new Blob([bytes]))
        active.owned.push(url)
        active.originals.set(source, url)
      }
      setOriginals(sources.map(source => active.originals.get(source)!))
      if ((compact ? sources.slice(0, 1) : sources).every(source => urls[source])) setFailed(false)
      setPreview({ open: true, current: index })
    } catch {
      if (!active.controller.signal.aborted) setFailed(true)
    } finally {
      if (!active.controller.signal.aborted) setOpening(false)
    }
  }
  const previewConfig = {
    ...preview,
    onChange: (current: number) => setPreview(value => ({ ...value, current })),
    onOpenChange: (open: boolean) => setPreview(value => ({ ...value, open })),
    afterOpenChange: (open: boolean) => { if (!open && trigger.current?.isConnected) trigger.current.focus() },
  }
  if (!sources.length) return <>—</>
  if (compact) return (
    <div ref={root} className="table-image-gallery">
      <Image.PreviewGroup items={originals} preview={previewConfig}>
        <ImageThumbnail src={urls[sources[0]!]} label={label} busy={opening} failed={failed}
          onOpen={() => void open(0)} onRetry={() => setAttempt(value => value + 1)} />
        {showCount && <Button type="link" disabled={opening} aria-label={`${failed ? '重试' : '查看'}${label}，共 ${sources.length} 张`}
          onClick={() => void open(0)}>
          {opening ? '加载原图…' : failed ? '重试图集' : `共 ${sources.length} 张`}
        </Button>}
      </Image.PreviewGroup>
    </div>
  )
  return (
    <div ref={root}>
      <Image.PreviewGroup items={originals} preview={previewConfig}>
        <div className="private-gallery-grid" style={{ gridTemplateColumns: `repeat(${sources.length === 1 ? 1 : 3}, minmax(0, 1fr))`, maxWidth: sources.length === 1 ? 360 : 540 }}>
          {sources.map((source, index) => <div key={source} className="private-gallery-slot">
            {urls[source] ? <Button type="text" disabled={opening} aria-label={`预览${label} ${index + 1}`} className="private-gallery-trigger" onClick={() => void open(index)}><Image preview={false} src={urls[source]} alt={`${label} ${index + 1}`} width="100%" height="100%" styles={{ image: { width: '100%', height: '100%', objectFit: 'cover' } }} onError={() => { setUrls(value => { const next = { ...value }; delete next[source]; return next }); setFailed(true) }} /></Button> : <span className="private-gallery-placeholder">{failed ? '图片读取失败' : '图片加载中…'}</span>}
          </div>)}
        </div>
        <div className="private-gallery-status" aria-live="polite">
          {opening && <span>正在加载原图…</span>}
          {failed && <Button size="small" onClick={() => setAttempt(value => value + 1)}>图片读取失败，重试图片</Button>}
        </div>
      </Image.PreviewGroup>
    </div>
  )
}
