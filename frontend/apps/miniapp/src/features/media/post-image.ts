import { uploadKey } from './api'

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
const TARGET_BYTES = 1024 * 1024
const MAX_LOCAL_BYTES = 20 * 1024 * 1024

export interface UploadImageItem { path: string; key: string }
type Prepared = { path: string; owned: boolean }

export function imageFileSize(path: string): Promise<number> {
  return new Promise((resolve, reject) => uni.getFileSystemManager().getFileInfo({
    filePath: path,
    success: result => {
      if (!Number.isFinite(result.size) || result.size <= 0) reject(new Error('图片为空或大小无效'))
      else resolve(result.size)
    },
    fail: () => reject(new Error('图片临时文件不可用，请重新选择')),
  }))
}

function remove(path: string) {
  uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
}

async function prepare(path: string, current: () => boolean): Promise<Prepared> {
  const generated = new Set<string>()
  let selected = path
  let accepted = false
  try {
    let size = await imageFileSize(path)
    if (!current()) throw new Error('学校、登录状态或页面已改变')
    if (size > MAX_LOCAL_BYTES) throw new Error('源图片超过 20 MiB，请裁剪后重试')
    const info = await new Promise<UniNamespace.GetImageInfoSuccessData | undefined>(resolve => uni.getImageInfo({
      src: path, success: resolve, fail: () => resolve(undefined),
    }))
    if (!current()) throw new Error('学校、登录状态或页面已改变')
    if (info) {
      if (info.width > 8192 || info.height > 8192 || info.width * info.height > 24_000_000) {
        throw new Error('图片尺寸过大，请裁剪后重试')
      }
      if (size > TARGET_BYTES || Math.max(info.width, info.height) > 2048) {
        outer: for (const edge of [2048, 1600, 1280, 1024]) {
          const ratio = Math.min(1, edge / Math.max(info.width, info.height))
          for (const quality of [82, 72, 62]) {
            if (!current()) throw new Error('学校、登录状态或页面已改变')
            let output: string
            try {
              output = await new Promise<string>((resolve, reject) => uni.compressImage({
                src: path, quality,
                compressedWidth: Math.max(1, Math.round(info.width * ratio)),
                compressedHeight: Math.max(1, Math.round(info.height * ratio)),
                success: result => resolve(result.tempFilePath), fail: reject,
              }))
            } catch {
              break outer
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
            if (size <= TARGET_BYTES) break outer
          }
        }
      }
    }
    if (!current()) throw new Error('学校、登录状态或页面已改变')
    if (size > MAX_UPLOAD_BYTES) throw new Error('图片预压缩后仍超过 5 MiB，请裁剪后重试')
    accepted = true
    return { path: selected, owned: generated.has(selected) }
  } finally {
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
