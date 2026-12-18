import { writeLocalFile } from '../../shared/local-files'
import { schoolsApi } from './api'
import { onScopeChange, scopeKey } from './context'
import { createFileCache } from '../../shared/file-cache'
import { createDownloadQueue } from '../../shared/download-queue'
let serial = 0
function unlink(path: string) {
  uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
}
const files = createFileCache(unlink, 24, 16 * 1024 * 1024)
const queue = createDownloadQueue(1)
onScopeChange(files.clear)
export const releaseBranding = files.release
type Slot = 'logo' | 'header'
const key = (school: string, slot: Slot, revision: number) => JSON.stringify([scopeKey(), school, slot, revision])
export const retainBranding = (school: string, slot: Slot, revision: number, path: string, owner: object) => files.retain(key(school, slot, revision), path, owner)
export const invalidateBranding = (school: string, slot: Slot, revision: number, path: string) => files.invalidate(key(school, slot, revision), path)
export function brandingFile(school: string, slot: Slot, revision: number, owner?: object) {
  const scope = scopeKey()
  return files.read(key(school, slot, revision), signal => queue.run(async () => {
    const bytes = await schoolsApi.branding(school, slot, signal)
    if (scope !== scopeKey()) throw new Error('学校或账号已变化')
    const path = `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-brand-${Date.now()}-${serial++}.img`
    await writeLocalFile(path, bytes, signal)
    if (scope !== scopeKey()) {
      unlink(path)
      throw new Error('学校或账号已变化')
    }
    return { path, bytes: bytes.byteLength }
  }, signal, slot === 'logo' ? 'interaction' : 'background'), owner)
}
export const defaultTheme = {
  theme_primary: '#6A5AF9',
  theme_secondary: '#8F6BFF',
  theme_text_color: '#FFFFFF',
}
export function themeColor(value: unknown, fallback: string) {
  return typeof value === 'string' && /^#[\da-fA-F]{6}$/.test(value) ? value : fallback
}
