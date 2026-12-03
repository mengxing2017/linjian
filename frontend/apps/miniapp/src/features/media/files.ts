import { mediaApi, type UploadPurpose, uploadKey } from './api'
import { onScopeChange, scopeKey } from '../school-context/context'
import { createFileCache } from '../../shared/file-cache'
import { imageFileSize, MAX_UPLOAD_BYTES } from './post-image'
import type { DownloadPriority } from '../../shared/download-queue'
import { recordPerformance } from '../../shared/performance'
let sequence = 0
const sessionStarted = Date.now()
let sweeping: Promise<void> | undefined
function sweepPreviousImages() {
  if (sweeping) return sweeping
  const manager = uni.getFileSystemManager()
  if (typeof manager.readdir !== 'function') return Promise.resolve()
  const root = (uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH
  sweeping = new Promise<void>(resolve => manager.readdir({
    dirPath: root,
    success: result => {
      const previous = result.files.filter(name => {
        const match = /^linjian-(\d+)-\d+\.img$/.exec(name)
        return match && Number(match[1]) < sessionStarted
      })
      let index = 0
      const next = () => {
        const name = previous[index++]
        if (!name) { resolve(); return }
        manager.unlink({ filePath: `${root}/${name}`, complete: next })
      }
      next()
    },
    fail: () => resolve(),
  }))
  return sweeping
}
function unlink(path: string) {
  uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
}
const files = createFileCache(unlink)
onScopeChange(files.clear)
export const releaseImages = files.release
export const imageCacheSnapshot = files.snapshot
export async function uploadImage(school: string, filePath: string, purpose: UploadPurpose = "post_image", key = uploadKey(), current: () => boolean = () => true) {
  const scope = scopeKey()
  const active = () => scope === scopeKey() && current()
  if (await imageFileSize(filePath) > MAX_UPLOAD_BYTES) throw new Error('图片不能超过 5 MiB')
  if (!active()) throw new Error('学校、登录状态或页面已改变')
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) =>
    uni.getFileSystemManager().readFile({
      filePath,
      success: (r) =>
        typeof r.data === 'string' ? reject(new Error('图片读取格式错误')) : resolve(r.data),
      fail: () => reject(new Error('图片读取失败，请重新选择')),
    }),
  )
  if (!active()) throw new Error('学校、登录状态或页面已改变')
  if (!bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('图片须为非空文件且不能超过 5 MiB')
  return mediaApi.upload(school, bytes, purpose, key)
}
function imageKey(school: string, source: string, variant?: 'feed') {
  return `${scopeKey()}:${school}:${source}:${variant ?? 'original'}`
}
export function invalidateImage(school: string, source: string, variant?: 'feed') {
  files.invalidate(imageKey(school, source, variant))
}
export function imagePath(school: string, source: string, owner?: object, variant?: 'feed', priority: DownloadPriority = 'visible'): Promise<string> {
  // Public external images carry no Authorization header.
  if (/^https:\/\//i.test(source)) return Promise.resolve(source)
  const key = imageKey(school, source, variant)
  const scope = scopeKey()
  return files.read(key, async signal => {
    void sweepPreviousImages().catch(() => {})
    const started = Date.now()
    const bytes = await mediaApi.download(school, source, signal, variant, priority)
    recordPerformance({ stage: 'download_total', durationMs: Date.now() - started, bytes: bytes.byteLength, priority })
    if (scope !== scopeKey() || signal.aborted) throw new Error('学校或登录状态已改变')
    const path = `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-${Date.now()}-${sequence++}.img`
    const writing = Date.now()
    await new Promise<void>((resolve, reject) =>
      uni
        .getFileSystemManager()
        .writeFile({ filePath: path, data: bytes, success: () => resolve(), fail: cause => { unlink(path); reject(cause) } }),
    )
    recordPerformance({ stage: 'image_write', durationMs: Date.now() - writing, bytes: bytes.byteLength })
    if (scope !== scopeKey() || signal.aborted) {
      unlink(path)
      throw new Error('学校或登录状态已改变')
    }
    return { path, bytes: bytes.byteLength }
  }, owner)
}

export async function keepDraftImages(school: string, draft: string, sources: string[]) {
  return mediaApi.lease(school, draft, sources)
}
