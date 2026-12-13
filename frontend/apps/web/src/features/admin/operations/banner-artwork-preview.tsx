import { useState } from 'react'
import { Alert, Button, Image } from 'antd'
import type { Picture } from '../../../shared/image-picker'
import { HOME_BANNER_RATIO, homeBannerWarnings } from './api'

export function BannerArtworkPreview({ picture, title, details = false, compact = false }: { picture: Picture; title?: string; details?: boolean; compact?: boolean }) {
  const [decoded, setDecoded] = useState<{ source?: string; width: number; height: number }>()
  const [broken, setBroken] = useState<string>()
  const size = decoded?.source === picture.url ? decoded : undefined
  const metadata = { ...picture, width: picture.width ?? size?.width, height: picture.height ?? size?.height }
  return <div>
    {!compact && <p>首页展示预览（3:1，完整显示；点击可放大）</p>}
    <div style={{ width: '100%', aspectRatio: String(HOME_BANNER_RATIO), background: '#f3f4f6', overflow: 'hidden', borderRadius: 9 }}>
      {picture.url && broken !== picture.url ? <Image key={picture.url} src={picture.url} alt="广告横幅预览" width="100%" height="100%" styles={{ image: { width: '100%', height: '100%', objectFit: 'contain' } }} onError={() => setBroken(picture.url)} onLoad={event => {
        const image = event.currentTarget
        setDecoded({ source: picture.url, width: image.naturalWidth, height: image.naturalHeight })
      }} /> : <div className="home-banner-preview-empty">横幅图片加载失败</div>}
    </div>
    {details && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}><span style={{ flex: 1 }}>{title}</span><Button disabled>查看详情</Button></div>}
    <p>实际尺寸：{metadata.width && metadata.height ? `${metadata.width}×${metadata.height} px` : '待图片加载'}{picture.size_bytes ? ` · ${Math.ceil(picture.size_bytes / 1024)} KiB` : ''}</p>
    {homeBannerWarnings(metadata).map(message => <Alert key={message} type="warning" title={message} />)}
    {!compact && <p>图片点击查看大图；已配置的站内跳转由独立“查看详情”按钮执行。</p>}
  </div>
}
