import { ImagePicker, type Picture } from '../../../shared/image-picker'
import type { ReactNode } from 'react'
import { product } from './api'
import { contactQrAccept, contactQrHint, contactQrProblem, validateContactQr } from './contact-qr-policy'
import { BannerArtworkPreview } from './banner-artwork-preview'
import { HOME_BANNER_HINT } from './api'
export function MediaPicker({ school, value, onChange, label, onBusyChange, context = 'operation.banner.create', accept, hint, validateFile, prepare, contactQr = false, qrCode = false, disabled, required, renderPreview }: { context?: string; school?: string; value: string | null; onChange: (id: string | null) => void; label: string; onBusyChange?: (busy: boolean) => void; accept?: string; hint?: string; validateFile?: (file: File) => Promise<void>; prepare?: (id: string) => Promise<void>; contactQr?: boolean; qrCode?: boolean; disabled?: boolean; required?: boolean; renderPreview?: (picture: Picture) => ReactNode }) {
  const qr = contactQr || qrCode
  const banner = context.startsWith('operation.banner.') && !qr
  return <ImagePicker uploadPrepared={contactQr} disabled={disabled} required={required} scope={`${school ?? 'platform'}:${context}:${contactQr ? 'customer-contact' : qr ? 'qr' : 'artwork'}`} value={value} label={label} onChange={onChange} onBusyChange={onBusyChange}
    accept={qr ? contactQrAccept : accept} hint={qr ? contactQrHint : hint ?? (banner ? HOME_BANNER_HINT : undefined)} validateFile={qr ? validateContactQr : validateFile} prepare={contactQr ? async id => { await product.artwork.prepareContactQr(id) } : prepare}
    renderPreview={renderPreview ?? (banner ? picture => <BannerArtworkPreview picture={picture} /> : undefined)}
    pictureProblem={qr ? contactQrProblem : undefined}
    load={page => product.artwork.list(school, page, context)}
    upload={async file => product.artwork.upload(school, await file.arrayBuffer(), context, contactQr ? 'customer_contact_qr' : qr ? 'qr_code' : undefined)}
    source={id => `${school ? `/api/v1/schools/${school}` : '/api/v1/platform'}/resource-artwork/${id}${school ? '?context='+encodeURIComponent(context) : ''}`} />
}
