import { createCancellation } from './cancellation'
import { writeLocalFile } from './local-files'

type Signal = ReturnType<typeof createCancellation>['signal']
type Entry = { id: string; group: string; file: string; expires: number; bytes: number }
const storage = 'linjian:miniapp:own-materials:v1'
const prefix = /^linjian-own-material-\d+-\d+\.(?:png|jpg|webp)$/
const limit = 20 * 1024 * 1024
const ttl = 15 * 60_000
let sequence = 0
let entries: Entry[] | undefined
let timer: ReturnType<typeof setTimeout> | undefined
const pending = new Map<string, { group: string; id: string; stop: () => void; promise: Promise<string> }>()
const path = (file: string) => `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/${file}`
function remove(file: string) {
  try { uni.getFileSystemManager().unlink({ filePath: path(file), fail: () => {} }) } catch { return }
}
function index() {
  if (!entries) {
    try {
      const saved: unknown = uni.getStorageSync(storage)
      entries = Array.isArray(saved) ? saved.filter((entry): entry is Entry => !!entry && typeof entry.group === 'string' && typeof entry.id === 'string' && prefix.test(entry.file) && Number.isFinite(entry.expires) && Number.isFinite(entry.bytes)) : []
    } catch { entries = [] }
  }
  return entries
}
function save(next: Entry[]) {
  entries = next
  try { uni.setStorageSync(storage, next) } catch { /* In-memory cache remains usable. */ }
  schedule(next)
}
function schedule(next: Entry[]) {
  globalThis.clearTimeout(timer)
  timer = next.length ? setTimeout(pruneMaterials, Math.max(0, Math.min(...next.map(entry => entry.expires)) - Date.now())) : undefined
}
export function pruneMaterials() {
  const previous = index()
  const live = previous.filter(entry => {
    if (entry.expires > Date.now()) return true
    remove(entry.file)
    return false
  })
  if (live.length !== previous.length) save(live)
  else schedule(live)
}
export function discardMaterials(match: (group: string, id: string) => boolean = () => true) {
  for (const [key, read] of pending) {
    if (match(read.group, read.id)) { pending.delete(key); read.stop() }
  }
  const previous = index()
  const live = previous.filter(entry => {
    if (!match(entry.group, entry.id)) return true
    remove(entry.file)
    return false
  })
  if (live.length !== previous.length) save(live)
}
export const materialGroup = (...parts: unknown[]) => JSON.stringify(parts)
export function materialPath(group: string, id: string, deadline: number, extension: 'png' | 'jpg' | 'webp', download: (signal: Signal) => Promise<ArrayBuffer>, write = writeLocalFile) {
  pruneMaterials()
  const key = JSON.stringify([group, id]), existing = pending.get(key)
  const cached = index().find(entry => entry.group === group && entry.id === id)
  if (Number.isFinite(deadline) && deadline <= Date.now()) return Promise.reject(new Error('证明材料已不可查看'))
  if (cached) return Promise.resolve(path(cached.file))
  if (existing) return existing.promise
  const operation = createCancellation()
  const expires = Math.min(deadline || Infinity, Date.now() + ttl)
  const file = `linjian-own-material-${Date.now()}-${++sequence}.${extension}`
  const promise = Promise.resolve().then(async () => {
    const check = () => {
      if (operation.signal.aborted || expires <= Date.now()) throw new Error('证明材料已不可查看')
    }
    check()
    const bytes = await download(operation.signal)
    check()
    const local = path(file)
    await write(local, bytes, operation.signal)
    try { check() } catch (error) { remove(file); throw error }
    const next = index().slice()
    next.push({ group, id, file, expires, bytes: bytes.byteLength })
    let size = next.reduce((total, entry) => total + entry.bytes, 0)
    while ((next.length > 1 && size > limit) || next.length > 12) {
      const oldest = next.shift()!
      size -= oldest.bytes
      remove(oldest.file)
    }
    save(next)
    return local
  }).finally(() => { if (pending.get(key)?.promise === promise) pending.delete(key) })
  pending.set(key, { group, id, stop: operation.abort, promise })
  return promise
}
