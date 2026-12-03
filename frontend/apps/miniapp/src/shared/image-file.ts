import { readLocalFile } from './local-files'
/** Read a platform image path without granting any upload authority. */
export async function readImageFile(path: string): Promise<ArrayBuffer> {
  const bytes = await readLocalFile(path)
  if (!bytes.byteLength) throw new Error('头像图片不能为空')
  if (bytes.byteLength > 5 * 1024 * 1024) throw new Error('头像不能超过 5 MiB')
  return bytes
}
