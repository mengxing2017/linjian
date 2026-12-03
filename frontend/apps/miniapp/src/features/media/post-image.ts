import { recordPerformance } from '../../shared/performance'
import { platformOperation } from '../../shared/platform-operation'
import { uploadKey } from './api'

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
const TARGET_BYTES = 1024 * 1024
const MAX_LOCAL_BYTES = 20 * 1024 * 1024

export interface UploadImageItem { path: string; key: string }
type Prepared = { path: string; owned: boolean }

export function imageFileSize(path: string): Promise<number> {
  return platformOperation<number>((resolve, reject) => uni.getFileSystemManager().getFileInfo({
    filePath: path,
    success: result => {
      if (!Number.isFinite(result.size) || result.size <= 0) reject(new Error('图片为空或大小无效'))
      else resolve(result.size)
    },
    fail: () => reject(new Error('图片临时文件不可用，请重新选择')),
  }), '图片信息读取超时，请重新选择')
}

function remove(path: string) {
  uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
}

async function prepare(path: string, current: () => boolean): Promise<Prepared> {
  const generated = new Set<string>()
  let selected = path
  let accepted = false, attempts = 0
  const started = Date.now()
  try {
    let size = await imageFileSize(path)
    if (!current()) throw new Error('学校、登录状态或页面已改变')
    if (size > MAX_LOCAL_BYTES) throw new Error('源图片超过 20 MiB，请裁剪后重试')
    const info = await platformOperation<UniNamespace.GetImageInfoSuccessData | undefined>(resolve => uni.getImageInfo({
      src: path, success: resolve, fail: () => resolve(undefined),
    }), '图片信息读取超时，请重新选择')
    if (!current()) throw new Error('学校、登录状态或页面已改变')
    if (info) {
      if (info.width > 8192 || info.height > 8192 || info.width * info.height > 24_000_000) {
        throw new Error('图片尺寸过大，请裁剪后重试')
      }
      if (size > TARGET_BYTES || Math.max(info.width, info.height) > 1600) {
        for (const [edge, quality] of [[1600, 72], [1280, 62], [1024, 55]]) {
          const ratio = Math.min(1, edge / Math.max(info.width, info.height))
          if (!current()) throw new Error('学校、登录状态或页面已改变')
          attempts++
          let output: string
          try {
            output = await platformOperation<string>((resolve, reject) => uni.compressImage({
              src: path, quality,
              compressedWidth: Math.max(1, Math.round(info.width * ratio)),
              compressedHeight: Math.max(1, Math.round(info.height * ratio)),
              success: result => resolve(result.tempFilePath), fail: reject,
            }), '图片压缩超时，请重试', { late: output => { if (output !== path) remove(output) } })
          } catch {
            break
          }
          if (output !== path) generated.add(output)
          if (!current()) throw new Error('学校、登录状态或页面已改变')
          const outputSize = await imageFileSize(output)
          if (outputSize < size) {
            const previous = selected
            selected = output
            size = outputSize
            if (previous !== output && generated.delete(previous)) remove(previous)
          } else if (output !== selected && generated.delete(output)) remove(output)
          if (size <= TARGET_BYTES) break
        }
      }
    }
    if (!current()) throw new Error('学校、登录状态或页面已改变')
    if (size > MAX_UPLOAD_BYTES) throw new Error('图片预压缩后仍超过 5 MiB，请裁剪后重试')
    accepted = true
    return { path: selected, owned: generated.has(selected) }
  } finally {
    recordPerformance({ stage: 'image_prepare', durationMs: Date.now() - started, count: attempts, outcome: accepted ? 'success' : 'error' })
    for (const output of generated) if (!accepted || output !== selected) remove(output)
  }
}

export function createPostImagePreparation() {
  const entries = new Map<string, Prepared>()
  let generation = 0
  function release(key: string) {
    const entry = entries.get(key)
    entries.delete(key)
    if (entry?.owned) remove(entry.path)
  }
  return {
    async prepare(item: UploadImageItem, current: () => boolean) {
      const turn = generation
      const active = () => turn === generation && current()
      const cached = entries.get(item.key)
      if (cached) {
        try {
          await imageFileSize(cached.path)
          if (!active()) throw new Error('学校、登录状态或页面已改变')
          return cached.path
        } catch {
          if (!active()) throw new Error('学校、登录状态或页面已改变')
          release(item.key)
          item.key = uploadKey()
        }
      }
      const output = await prepare(item.path, active)
      if (!active()) {
        if (output.owned) remove(output.path)
        throw new Error('学校、登录状态或页面已改变')
      }
      entries.set(item.key, output)
      return output.path
    },
    release,
    clear() {
      generation++
      for (const key of entries.keys()) release(key)
    },
  }
}
