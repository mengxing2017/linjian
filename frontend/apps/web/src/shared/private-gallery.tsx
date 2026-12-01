import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Image } from 'antd'

type GallerySession = { controller: AbortController; owned: string[]; originals: Map<string, string> }
export function PrivateGallery({ sources, load }: {
  sources: string[]
  load: (source: string, signal: AbortSignal, variant?: 'feed') => Promise<ArrayBuffer>
}) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [originals, setOriginals] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState({ open: false, current: 0 })
  const [opening, setOpening] = useState(false)
  const root = useRef<HTMLDivElement>(null)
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
      for (const source of selected) {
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
  }, [key, attempt])
  async function open(index: number) {
    const active = session.current
    if (!active || opening) return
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
      setPreview({ open: true, current: index })
    } catch {
      if (!active.controller.signal.aborted) setFailed(true)
    } finally {
      if (!active.controller.signal.aborted) setOpening(false)
    }
  }
  return (
    <div ref={root}>
      <Image.PreviewGroup items={originals} preview={{ ...preview, onChange: current => setPreview(value => ({ ...value, current })), onOpenChange: open => setPreview(value => ({ ...value, open })) }}>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${sources.length === 1 ? 1 : 3}, minmax(0, 1fr))`, gap: 8, maxWidth: 540 }}>
          {sources.map((source, index) => <div key={source}>
            {urls[source] ? <Button type="text" disabled={opening} aria-label={`预览帖子图片 ${index + 1}`} style={{ height: 'auto', width: '100%', padding: 0 }} onClick={() => void open(index)}><Image preview={false} src={urls[source]} alt={`帖子图片 ${index + 1}`} width="100%" style={{ aspectRatio: '1', objectFit: 'cover' }} /></Button> : <span>图片加载中…</span>}
          </div>)}
        </div>
        {opening && <span>正在加载原图…</span>}
        {failed && <Alert type="error" title="图片读取失败" action={<Button onClick={() => setAttempt(value => value + 1)}>重试图片</Button>} />}
      </Image.PreviewGroup>
    </div>
  )
}
