import { writeLocalFile } from '../../shared/local-files'
import { miniappUserApi } from './api'
import { onScopeChange, scopeKey } from '../school-context/context'
import { createFileCache } from '../../shared/file-cache'
import { readImageFile } from '../../shared/image-file'
import { defaultAvatarFile, invalidateDefaultAvatar, releaseDefaultAvatar, retainDefaultAvatar } from '../../shared/default-avatar-files'
let serial = 0
function unlink(path: string) {
  uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
}
const files = createFileCache(unlink, 24, 16 * 1024 * 1024)
onScopeChange(files.clear)
export function releaseAvatars(owner: object) { releaseDefaultAvatar(owner); files.release(owner) }
export function invalidateAvatar(source: string, path: string, owner: object) {
  if (!invalidateDefaultAvatar(source, path, owner)) files.invalidate(`${scopeKey()}:${source}`, path)
}
export function retainAvatar(source: string, path: string, owner: object) {
  return retainDefaultAvatar(path, owner) || files.retain(`${scopeKey()}:${source}`, path, owner)
}
export async function uploadAvatar(path: string) {
  const scope = scopeKey()
  const bytes = await readImageFile(path)
  if (scope !== scopeKey()) throw new Error('登录状态已改变')
  return miniappUserApi.uploadAvatar(bytes)
}
export function avatarFile(url: string, owner?: object) {
  const shared = defaultAvatarFile(url, miniappUserApi.avatar, owner)
  if (shared) return shared
  const scope = scopeKey()
  return files.read(`${scope}:${url}`, async signal => {
    const bytes = await miniappUserApi.avatar(url, signal)
    if (scope !== scopeKey()) throw new Error('登录状态已改变')
    const path = `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-avatar-${Date.now()}-${serial++}.img`
    await writeLocalFile(path, bytes, signal)
    if (scope !== scopeKey()) {
      unlink(path)
      throw new Error('登录状态已改变')
    }
    return { path, bytes: bytes.byteLength }
  }, owner)
}
