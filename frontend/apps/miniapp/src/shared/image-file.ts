/** Read a platform image path without granting any upload authority. */
export async function readImageFile(path: string): Promise<ArrayBuffer> {
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) =>
    uni.getFileSystemManager().readFile({
      filePath: path,
      success: (result) => typeof result.data === 'string'
        ? reject(new Error('图片读取失败')) : resolve(result.data),
      fail: () => reject(new Error('图片读取失败，请重新选择头像')),
    }),
  )
  if (!bytes.byteLength) throw new Error('头像图片不能为空')
  if (bytes.byteLength > 5 * 1024 * 1024) throw new Error('头像不能超过 5 MiB')
  return bytes
}
