import { useState } from 'react'
import { Button, Image, Tooltip } from 'antd'

/** The button reserves the same space for loading, decode errors and loaded images. */
export function ImageThumbnail({ src, label, width = 56, height = width, busy, failed, onOpen, onRetry }: {
  src?: string
  label: string
  width?: number
  height?: number
  busy?: boolean
  failed?: boolean
  onOpen: () => void
  onRetry: () => void
}) {
  const [brokenSource, setBrokenSource] = useState<string>()
  const broken = failed || Boolean(src && brokenSource === src)
  return <Tooltip title={broken ? '图片读取失败，点击重试' : src ? '点击查看完整图片' : '图片加载中'}>
    <Button
      className="image-thumbnail"
      style={{ width, height, minWidth: width, padding: 0, border: 0, overflow: 'hidden', flex: 'none' }}
      aria-label={broken ? `重试${label}` : `预览${label}`}
      disabled={busy || (!src && !broken)}
      onClick={() => { if (broken) { setBrokenSource(undefined); onRetry() } else onOpen() }}
    >
      {src && !broken ? <Image src={src} alt={label} width={width} height={height} preview={false}
        styles={{ image: { width, height, objectFit: 'contain' } }} onError={() => setBrokenSource(src)} />
        : <span className="image-thumbnail-status">{broken ? '重试' : '加载中'}</span>}
    </Button>
  </Tooltip>
}

/** Public/authenticated browser URLs; private byte downloads stay in their feature. */
export function ThumbnailGallery({ sources, label = '图片', width = 56, height = width, showCount = false }: {
  sources: string[]
  label?: string
  width?: number
  height?: number
  showCount?: boolean
}) {
  return <UrlGallery key={JSON.stringify(sources)} sources={sources} label={label} width={width} height={height} showCount={showCount} />
}

function UrlGallery({ sources, label, width, height, showCount }: {
  sources: string[]; label: string; width: number; height: number; showCount: boolean
}) {
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  if (!sources.length) return <>—</>
  return <div className="table-image-gallery">
    <Image.PreviewGroup items={sources} preview={{ open, onOpenChange: setOpen }}>
      <ImageThumbnail key={attempt} src={sources[0]} label={label} width={width} height={height}
        onOpen={() => setOpen(true)} onRetry={() => setAttempt(value => value + 1)} />
      {showCount && <Button type="link" aria-label={`查看${label}，共 ${sources.length} 张`} onClick={() => setOpen(true)}>共 {sources.length} 张</Button>}
    </Image.PreviewGroup>
  </div>
}
