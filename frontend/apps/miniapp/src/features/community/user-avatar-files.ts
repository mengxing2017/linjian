import { communityApi } from './api'
import { scopeKey, onScopeChange } from '../school-context/context'
import { createFileCache } from '../../shared/file-cache'
import { writeLocalFile } from '../../shared/local-files'

let serial = 0
const files = createFileCache(path => { uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} }) }, 24, 16 * 1024 * 1024)
onScopeChange(files.clear)
export const releaseUserAvatars = files.release
export async function userAvatarFile(source: string, owner: object) {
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
