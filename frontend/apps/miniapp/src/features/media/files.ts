import { mediaApi, type UploadPurpose, uploadKey } from './api'
import { onScopeChange, scopeKey } from '../school-context/context'
import { createFileCache } from '../../shared/file-cache'
import { imageFileSize, MAX_UPLOAD_BYTES } from './post-image'
import type { DownloadPriority } from '../../shared/download-queue'
import { recordPerformance } from '../../shared/performance'
import { readLocalFile, writeLocalFile } from '../../shared/local-files'
import { platformOperation } from '../../shared/platform-operation'
let sequence = 0
const sessionStarted = Date.now()
let sweeping: Promise<void> | undefined
function stableHash(value: string, seed: number) {
  let hash = seed
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
interface BannerImage { image_url: string | null; image_ref?: { id: string } }
export function bannerImageKey(image: BannerImage) {
  return JSON.stringify([image.image_url, image.image_ref?.id])
}
function bannerFilePrefix(school: string) {
  return `linjian-banner-${encodeURIComponent(school)}_`
}
function bannerFileName(school: string, image: BannerImage) {
  const key = bannerImageKey(image)
  return `${bannerFilePrefix(school)}${stableHash(key, 0x811c9dc5)}-${stableHash(key, 0x01000193)}.img`
}
function imageRoot() {
  return (uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH
}
function sweepPreviousImages() {
  if (sweeping) return sweeping
  const manager = uni.getFileSystemManager()
  if (typeof manager.readdir !== 'function') return Promise.resolve()
  const root = (uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH
  sweeping = platformOperation<{ files: string[] }>((resolve, reject) => manager.readdir({
    dirPath: root, success: resolve, fail: reject,
  }), '图片缓存清理超时').then(result => {
    for (const name of result.files) {
      const match = /^linjian-(\d+)-\d+\.img$/.exec(name)
      if (match && Number(match[1]) < sessionStarted) manager.unlink({ filePath: `${root}/${name}`, fail: () => {} })
    }
  }).catch(() => {})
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
  const bytes = await readLocalFile(filePath)
  if (!active()) throw new Error('学校、登录状态或页面已改变')
  if (!bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('图片须为非空文件且不能超过 5 MiB')
  return mediaApi.upload(school, bytes, purpose, key)
}
function imageKey(school: string, source: string, variant?: 'feed') {
  return `${scopeKey()}:${school}:${source}:${variant ?? 'original'}`
}
export function invalidateImage(school: string, source: string, variant?: 'feed', expectedPath?: string) {
  files.invalidate(imageKey(school, source, variant), expectedPath)
}
export function retainImage(school: string, source: string, owner: object, variant: 'feed' | undefined, path: string) {
  return /^https:\/\//i.test(source) ? source === path : files.retain(imageKey(school, source, variant), path, owner)
}
export function imagePath(school: string, source: string, owner?: object, variant?: 'feed', priority: DownloadPriority = 'visible'): Promise<string> {
  // Public external images carry no Authorization header.
  if (/^https:\/\//i.test(source)) return Promise.resolve(source)
  return downloadImage(imageKey(school, source, variant), school, source, owner, variant, priority)
}
function downloadImage(key: string, school: string, source: string, owner: object | undefined, variant: 'feed' | undefined, priority: DownloadPriority, persistentPath?: string) {
  const scope = scopeKey()
  return files.read(key, async signal => {
    void sweepPreviousImages().catch(() => {})
    const started = Date.now()
    const bytes = await mediaApi.download(school, source, signal, variant, priority)
    recordPerformance({ stage: 'download_total', durationMs: Date.now() - started, bytes: bytes.byteLength, priority })
    if (scope !== scopeKey() || signal.aborted) throw new Error('学校或登录状态已改变')
    const path = `${imageRoot()}/linjian-${Date.now()}-${sequence++}.img`
    const writing = Date.now()
    await writeLocalFile(path, bytes, signal)
    recordPerformance({ stage: 'image_write', durationMs: Date.now() - writing, bytes: bytes.byteLength })
    if (scope !== scopeKey() || signal.aborted) {
      unlink(path)
      throw new Error('学校或登录状态已改变')
    }
    if (persistentPath) {
      try { uni.getFileSystemManager().copyFileSync(path, persistentPath) }
      catch { removePersistentFile(persistentPath) }
    }
    return { path, bytes: bytes.byteLength }
  }, owner)
}

function removePersistentFile(path: string) {
  try { uni.getFileSystemManager().unlinkSync(path) }
  catch { /* Cache cleanup is best effort. */ }
}
function bannerDownloadKey(school: string, image: BannerImage) {
  return `${scopeKey()}:${school}:banner:${bannerImageKey(image)}`
}
function existingFile(path: string) {
  try { uni.getFileSystemManager().accessSync(path); return path }
  catch { return undefined }
}
export async function bannerImagePath(school: string, image: BannerImage, owner: object, priority: DownloadPriority) {
  const source = image.image_url
  if (!source) throw new Error('广告图片不可用')
  if (/^https:\/\//i.test(source)) return source
  const path = `${imageRoot()}/${bannerFileName(school, image)}`
  return existingFile(path) ?? await downloadImage(bannerDownloadKey(school, image), school, source, owner, undefined, priority, path)
}
export function removeBannerImage(school: string, image: BannerImage) {
  if (!image.image_url || /^https:\/\//i.test(image.image_url)) return
  files.invalidate(bannerDownloadKey(school, image))
  removePersistentFile(`${imageRoot()}/${bannerFileName(school, image)}`)
}

const bannerPruning = new Map<string, object>()
export function pruneBannerImages(school: string, images: BannerImage[]) {
  const turn = {}
  bannerPruning.set(school, turn)
  try {
    const root = imageRoot()
    const prefix = bannerFilePrefix(school)
    const keep = new Set(images.map(image => bannerFileName(school, image)))
    void platformOperation<{ files: string[] }>((resolve, reject) => uni.getFileSystemManager().readdir({
      dirPath: root, success: resolve, fail: reject,
    }), '广告图片缓存清理超时').then(result => {
      if (bannerPruning.get(school) !== turn) return
      for (const name of result.files) {
        if (name.startsWith(prefix) && !keep.has(name)) removePersistentFile(`${root}/${name}`)
      }
    }).catch(() => {}).finally(() => {
      if (bannerPruning.get(school) === turn) bannerPruning.delete(school)
    })
  } catch { bannerPruning.delete(school) }
}

export async function keepDraftImages(school: string, draft: string, sources: string[]) {
  return mediaApi.lease(school, draft, sources)
}
