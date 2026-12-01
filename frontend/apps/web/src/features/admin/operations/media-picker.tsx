import { ImagePicker } from '../../../shared/image-picker'
import { product } from './api'
import { contactQrAccept, contactQrHint, contactQrProblem, validateContactQr } from './contact-qr-policy'
export function MediaPicker({ school, value, onChange, label, onBusyChange, context = 'resource.school.write', accept, hint, validateFile, prepare, contactQr = false, qrCode = false }: { context?: string; school?: string; value: string | null; onChange: (id: string | null) => void; label: string; onBusyChange?: (busy: boolean) => void; accept?: string; hint?: string; validateFile?: (file: File) => Promise<void>; prepare?: (id: string) => Promise<void>; contactQr?: boolean; qrCode?: boolean }) {
  const qr = contactQr || qrCode
  return <ImagePicker scope={`${school ?? 'platform'}:${context}:${contactQr ? 'customer-contact' : qr ? 'qr' : 'artwork'}`} value={value} label={label} onChange={onChange} onBusyChange={onBusyChange}
    accept={qr ? contactQrAccept : accept} hint={qr ? contactQrHint : hint} validateFile={qr ? validateContactQr : validateFile} prepare={contactQr ? async id => { await product.resources.prepareContactQr(id) } : prepare}
    pictureProblem={qr ? contactQrProblem : undefined}
    load={page => product.resources.artwork(school, page, context)}
    upload={async file => product.resources.upload(school, await file.arrayBuffer(), context, contactQr ? 'customer_contact_qr' : qr ? 'qr_code' : undefined)}
    source={id => `${school ? `/api/v1/schools/${school}` : '/api/v1/platform'}/resource-artwork/${id}${school ? '?context='+encodeURIComponent(context) : ''}`} />
}
