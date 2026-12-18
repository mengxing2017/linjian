import { communityApi } from './api'
import { scopeKey, onScopeChange } from '../school-context/context'
import { createFileCache } from '../../shared/file-cache'
import { writeLocalFile } from '../../shared/local-files'
import { defaultAvatarFile, invalidateDefaultAvatar, releaseDefaultAvatar, retainDefaultAvatar } from '../../shared/default-avatar-files'

let serial = 0
const files = createFileCache(path => { uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} }) }, 24, 16 * 1024 * 1024)
onScopeChange(files.clear)
export function releaseUserAvatars(owner: object) { releaseDefaultAvatar(owner); files.release(owner) }
export function invalidateUserAvatar(source: string, path: string, owner: object) {
  if (!invalidateDefaultAvatar(source, path, owner)) files.invalidate(`${scopeKey()}:${source}`, path)
}
export function retainUserAvatar(source: string, path: string, owner: object) {
  return retainDefaultAvatar(path, owner) || files.retain(`${scopeKey()}:${source}`, path, owner)
}
export async function userAvatarFile(source: string, owner: object) {
  const shared = defaultAvatarFile(source, communityApi.authorAvatar, owner)
  if (shared) return shared
  const scope = scopeKey()
  return files.read(`${scope}:${source}`, async signal => {
    const bytes = await communityApi.userAvatar(source, signal)
    if (scope !== scopeKey()) throw new Error('登录状态已改变')
    const path = `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-user-avatar-${Date.now()}-${serial++}.img`
    await writeLocalFile(path, bytes, signal)
    if (scope !== scopeKey()) { uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} }); throw new Error('登录状态已改变') }
    return { path, bytes: bytes.byteLength }
  }, owner)
}
