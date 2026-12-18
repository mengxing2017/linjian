import { createCancellation } from './cancellation'
import type { Cancellation } from '../features/identity/api/contract'
import { defaultAvatarKey } from './default-avatar-path'
import { writeLocalFile } from './local-files'

type Download = (source: string, signal: Cancellation) => Promise<ArrayBuffer>
type Pending = { owners: Set<object>; anonymous: boolean; cancel: ReturnType<typeof createCancellation>; promise: Promise<string> }
type LocalFile = { bytes: number; used: number }
const maxEntries = 30, maxBytes = 2 * 1024 * 1024, maxFileBytes = 200 * 1024
const origin = (import.meta.env.VITE_LINJIAN_API_BASE_URL ?? '').replace(/\/+$/, '').toLowerCase()
const prefix = `linjian-default-avatar-${encodeURIComponent(origin)}_`
const start = Date.now()
let sequence = 0
let root = ''
const disk = new Map<string, LocalFile>()
const pending = new Map<string, Pending>()
const pins = new Map<object, { path: string; file: LocalFile }>()

function remove(path: string) {
  try { uni.getFileSystemManager().unlinkSync(path); return true }
  catch { return false }
}

function directory() {
  const path = (uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH
  if (path === root) return path
  const manager = uni.getFileSystemManager()
  const names = manager.readdirSync(path)
  disk.clear()
  for (const name of names) {
    if (!name.startsWith(prefix)) continue
    const filename = `${path}/${name}`
    if (/\.png\.\d+-\d+\.tmp$/.test(name)) { remove(filename); continue }
    if (!name.endsWith('.png')) continue
    try {
      const stat = manager.statSync(filename)
      if (Array.isArray(stat) || !stat.isFile()) continue
      disk.set(filename, { bytes: stat.size, used: stat.lastAccessedTime * 1000 })
    } catch { continue }
  }
  root = path
  return path
}

function reserve(bytes: number) {
  let total = [...disk.values()].reduce((sum, file) => sum + file.bytes, 0)
  const pinned = new Set([...pins.values()].map(pin => pin.path))
  for (const [path, file] of [...disk].sort(([, left], [, right]) => left.used - right.used)) {
    if (disk.size < maxEntries && total + bytes <= maxBytes) break
    if (pinned.has(path) || !remove(path)) continue
    disk.delete(path); total -= file.bytes
  }
  if (disk.size >= maxEntries || total + bytes > maxBytes) throw new Error('内置头像缓存达到预算')
}

function exists(path: string) {
  try { uni.getFileSystemManager().accessSync(path); return true }
  catch { return false }
}

function validPng(bytes: ArrayBuffer) {
  if (bytes.byteLength < 33 || bytes.byteLength > maxFileBytes) return false
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  const header = new Uint8Array(bytes, 0, 8)
  return signature.every((byte, index) => header[index] === byte)
}

async function read(key: string, source: string, download: Download, owner?: object) {
  const path = `${directory()}/${prefix}${key}.png`
  const local = disk.get(path)
  if (local && exists(path)) { local.used = Date.now(); if (owner) pins.set(owner, { path, file: local }); return path }
  disk.delete(path)
  let entry = pending.get(path)
  if (!entry) {
    const cancel = createCancellation()
    const job: Pending = { owners: new Set(), anonymous: false, cancel, promise: Promise.resolve('') }
    job.promise = Promise.resolve().then(async () => {
      if (cancel.signal.aborted) throw new Error('头像请求已取消')
      const bytes = await download(source, cancel.signal)
      if (!validPng(bytes)) throw new Error('内置头像格式无效')
      const temp = `${path}.${start}-${sequence++}.tmp`
      try {
        await writeLocalFile(temp, bytes, cancel.signal)
        if (cancel.signal.aborted) throw new Error('头像请求已取消')
        reserve(bytes.byteLength)
        uni.getFileSystemManager().renameSync(temp, path)
        const file = { bytes: bytes.byteLength, used: Date.now() }
        disk.set(path, file)
        for (const consumer of job.owners) pins.set(consumer, { path, file })
        return path
      } catch (cause) { remove(temp); throw cause }
    }).finally(() => { if (pending.get(path) === job) pending.delete(path) })
    pending.set(path, job)
    entry = job
  }
  if (owner) entry.owners.add(owner)
  else entry.anonymous = true
  return entry.promise
}

export function defaultAvatarFile(source: string, download: Download, owner?: object) {
  const key = defaultAvatarKey(source)
  if (key) return read(key, source, download, owner)
}

export function releaseDefaultAvatar(owner: object) {
  pins.delete(owner)
  for (const [path, entry] of pending) {
    if (entry.owners.delete(owner) && !entry.owners.size && !entry.anonymous) { pending.delete(path); entry.cancel.abort() }
  }
}

export function retainDefaultAvatar(path: string, owner: object) {
  const file = disk.get(path)
  if (!file || !exists(path)) return false
  file.used = Date.now(); pins.set(owner, { path, file })
  return true
}

export function invalidateDefaultAvatar(source: string, failedPath: string, owner: object) {
  const key = defaultAvatarKey(source)
  if (!key) return false
  const path = `${root}/${prefix}${key}.png`
  const pin = pins.get(owner)
  if (path === failedPath && pin?.path === path && pin.file === disk.get(path) && !pending.has(path)) { remove(path); disk.delete(path) }
  return true
}
