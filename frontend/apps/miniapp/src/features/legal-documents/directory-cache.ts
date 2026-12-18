import { displayApiOrigin } from '../../app/api-origin'
import { createDisplaySnapshots, displayDenied } from '../../shared/display-snapshots'
import { legalDocuments, type LegalSummary } from './api'

type Directory = Pick<LegalSummary, 'kind'>[]
const snapshots = createDisplaySnapshots('linjian:miniapp:legal-directory:v1', 24 * 60 * 60_000,
  (value): value is Directory => Array.isArray(value) && value.every(item => item?.kind === 'user_agreement' || item?.kind === 'privacy_policy'))
const pending = new Map<string, Promise<Directory>>()
export function cachedLegalDirectory() {
  const origin = displayApiOrigin()
  return origin ? snapshots.read(origin) : undefined
}
export function readLegalDirectory() {
  const origin = displayApiOrigin(), existing = pending.get(origin)
  if (existing) return existing
  const request = legalDocuments.list().then(list => {
    const value = list.map(({ kind }) => ({ kind }))
    if (origin === displayApiOrigin()) snapshots.write(origin, value)
    return value
  }).catch((cause: unknown) => {
    if (origin && displayDenied(cause)) snapshots.clear(origin)
    throw cause
  }).finally(() => pending.delete(origin))
  pending.set(origin, request)
  return request
}
