import type { CancellationInput, CancellationReceipt } from './api'

export const cancellationKey = 'linjian:miniapp:cancellation:v1'
export interface CancellationRecord {
  input: CancellationInput
  accountScope: string
  expiresAt: number
  autoResume?: boolean
  receipt?: CancellationReceipt
}
export function readCancellation(currentAccount: string): CancellationRecord | undefined {
  const saved = uni.getStorageSync(cancellationKey) as CancellationRecord | undefined
  if (!saved) return
  if (!(saved.expiresAt > Date.now()) || typeof saved.accountScope !== 'string' || !saved.accountScope || !/^[0-9a-f]{64}$/i.test(saved.input?.challenge ?? '') || !saved.input?.request_key) {
    uni.removeStorageSync(cancellationKey)
    return
  }
  if (currentAccount && saved.accountScope !== currentAccount) return
  return saved
}
export function saveCancellation(record: CancellationRecord) {
  uni.setStorageSync(cancellationKey, record)
}
export function resumeCancellation(currentAccount: string) {
  const record = readCancellation(currentAccount)
  return !!record && record.autoResume !== false
}
