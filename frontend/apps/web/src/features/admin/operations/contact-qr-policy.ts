export const contactQrHint = '静态 PNG/JPEG，≤512 KiB，短边≥256px、长边≤1600px。建议 100～300 KiB；上传后保存表单生效。'
export const contactQrAccept = 'image/png,image/jpeg'
export function contactQrProblem(picture: { size_bytes?: number; width?: number; height?: number; mime_type?: string }): string | undefined {
  if (!picture.size_bytes || !picture.width || !picture.height || !picture.mime_type) return '素材信息不足，需重新选择验证'
  if (!['image/png', 'image/jpeg'].includes(picture.mime_type)) return '二维码仅支持静态 PNG/JPEG'
  if (picture.size_bytes > 512 * 1024) return '二维码图片不能超过 512 KiB'
  if (Math.min(picture.width, picture.height) < 256 || Math.max(picture.width, picture.height) > 1600) return '二维码短边须至少 256px、长边不能超过 1600px'
}
export async function validateContactQr(file: File) {
  if (!file.size || file.size > 512 * 1024) throw new Error('二维码图片不能超过 512 KiB')
  if (!['image/png', 'image/jpeg'].includes(file.type)) throw new Error('二维码仅支持静态 PNG/JPEG')
  const source = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const picture = new Image()
      picture.onload = () => resolve(picture)
      picture.onerror = () => reject(new Error('二维码图片无法解码'))
      picture.src = source
    })
    const problem = contactQrProblem({ size_bytes: file.size, width: image.naturalWidth, height: image.naturalHeight, mime_type: file.type })
    if (problem) throw new Error(problem)
  } finally { URL.revokeObjectURL(source) }
}
