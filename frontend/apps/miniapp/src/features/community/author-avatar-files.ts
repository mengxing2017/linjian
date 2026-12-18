import { communityApi } from './api'
import { scopeKey, onScopeChange } from '../school-context/context'
import { createFileCache } from '../../shared/file-cache'
import { writeLocalFile } from '../../shared/local-files'
import { defaultAvatarFile, invalidateDefaultAvatar, releaseDefaultAvatar, retainDefaultAvatar } from '../../shared/default-avatar-files'

let serial = 0
const files = createFileCache(path => {
  uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
}, 24, 16 * 1024 * 1024)
onScopeChange(files.clear)
export function releaseAuthorAvatars(owner: object) {
  releaseDefaultAvatar(owner)
  files.release(owner)
}
export const authorAvatarCache = files.snapshot
const cacheKey = (source: string, author: string | null | undefined, version: string | null | undefined) =>
  JSON.stringify([scopeKey(), author && version ? [author, version] : source])
export function invalidateAuthorAvatar(source: string, author: string | null | undefined, version: string | null | undefined, path: string, owner: object) {
  if (!invalidateDefaultAvatar(source, path, owner)) files.invalidate(cacheKey(source, author, version), path)
}
export function retainAuthorAvatar(source: string, author: string | null | undefined, version: string | null | undefined, path: string, owner: object) {
  return retainDefaultAvatar(path, owner) || files.retain(cacheKey(source, author, version), path, owner)
}
export function authorAvatarFile(source: string, author: string | null | undefined, version: string | null | undefined, owner: object) {
  const shared = defaultAvatarFile(source, communityApi.authorAvatar, owner)
  if (shared) return shared
  const scope = scopeKey()
  // Content URLs carry authorization context; the cache can share only an explicit
  // author/version within the same authenticated school scope.
  const key = cacheKey(source, author, version)
  return files.read(key, async signal => {
    const bytes = await communityApi.authorAvatar(source, signal)
    if (scope !== scopeKey()) throw new Error('登录状态已改变')
    const path = `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-author-avatar-${Date.now()}-${serial++}.img`
    await writeLocalFile(path, bytes, signal)
    if (scope !== scopeKey()) {
      uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
      throw new Error('登录状态已改变')
    }
    return { path, bytes: bytes.byteLength }
  }, owner)
}
