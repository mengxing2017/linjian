import type { Cancellation } from '../features/identity/api/contract'
import { platformOperation } from './platform-operation'

export function readLocalFile(path: string) {
  return platformOperation<ArrayBuffer>((resolve, reject) => uni.getFileSystemManager().readFile({
    filePath: path,
    success: result => typeof result.data === 'string' ? reject(new Error('图片读取格式错误')) : resolve(result.data),
    fail: () => reject(new Error('图片读取失败，请重新选择')),
  }), '图片读取超时，请重新选择')
}
export async function writeLocalFile(path: string, data: ArrayBuffer, signal?: Cancellation) {
  const remove = () => {
    try { uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} }) }
    catch { /* Cleanup must not replace the original timeout or platform error. */ }
  }
  try {
    await platformOperation<void>((resolve, reject) => uni.getFileSystemManager().writeFile({
      filePath: path, data, success: () => resolve(), fail: reject,
    }), '图片保存超时，请重试', { signal, late: remove })
  } catch (cause) { remove(); throw cause }
}
