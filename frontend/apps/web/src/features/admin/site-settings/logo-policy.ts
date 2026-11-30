export async function validateLogoFile(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Logo 仅支持静态 PNG/JPEG/WebP')
  if (!file.size || file.size > 2 * 1024 * 1024) throw new Error('Logo 不能超过 2 MiB')
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Logo 图片损坏') })
  try {
    const { width, height } = bitmap
    if (width < 128 || height < 128 || width > 2048 || height > 2048)
      throw new Error('Logo 宽高必须在 128–2048 px 之间')
    if (width / height < 0.8 || width / height > 1.25)
      throw new Error('Logo 长宽比必须在 0.8–1.25 之间')
  } finally { bitmap.close() }
}
