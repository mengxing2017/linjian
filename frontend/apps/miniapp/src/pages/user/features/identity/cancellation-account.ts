import { credentials } from '../../../../app/credentials'
import { session } from '../../../../features/identity/session'
import { cancellationKey } from '../../../../features/identity/cancellation-record'
import { canClearCancellationAccount } from './cancellation-flow'

export function cancellationAccount() { return credentials.bundle?.user.id ?? session.user?.id ?? '' }
export function clearCancellationAccount(expected: string) {
  if (!canClearCancellationAccount(expected, cancellationAccount())) return
  const failures: unknown[] = []
  try { credentials.clear() } catch (failure) { failures.push(failure) }
  session.user = null
  session.ready = true
  session.state = 'guest'
  try {
    for (const key of uni.getStorageInfoSync().keys)
      if (key.startsWith('linjian:') && key !== cancellationKey) uni.removeStorageSync(key)
  } catch (failure) { failures.push(failure) }
  if (failures.length) throw new Error('账号注销已生效，但本地缓存未完全清理，请清理小程序存储')
}
