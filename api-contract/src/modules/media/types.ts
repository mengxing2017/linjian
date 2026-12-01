export type UploadPurpose = 'post_image' | 'feedback_evidence'
export interface UploadedMedia {
  id: string
  image_ref: { kind: 'asset'; id: string }
  purpose: string
  mime_type: string
  size_bytes: number
  width: number
  height: number
  expires_at: string
  url: string
}

export type PostImage = {
  asset_id: string
  position: number
  url: string
  thumbnail_url: string
  width: number
  height: number
  mime_type: string
  size_bytes: number
}
