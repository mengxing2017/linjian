import { recordPerformance } from './performance'
import { createCancellation as createFileCancellation } from './cancellation'
export { createCancellation as createFileCancellation } from './cancellation'
interface CachedFile { path: string; bytes: number }
interface Entry {
  promise: Promise<string>
  owners: Set<object>
  file?: CachedFile
  cancellation: ReturnType<typeof createFileCancellation>
  anonymous: boolean
}

export function createFileCache(remove: (path: string) => void, maxEntries = 48, maxBytes = 32 * 1024 * 1024) {
  const entries = new Map<string, Entry>()
  let generation = 0
  function prune(protectedEntry?: Entry, reserve = 0) {
    let bytes = 0
    for (const entry of entries.values()) bytes += entry.file?.bytes ?? 0
    for (const [key, entry] of entries) {
      if (entries.size + reserve <= maxEntries && bytes <= maxBytes) break
      if (!entry.file || entry.owners.size || entry === protectedEntry) continue
      entries.delete(key)
      bytes -= entry.file.bytes
      remove(entry.file.path)
    }
  }
  function read(key: string, load: (signal: ReturnType<typeof createFileCancellation>['signal']) => Promise<CachedFile>, owner?: object): Promise<string> {
    const existing = entries.get(key)
    if (existing) {
      recordPerformance({ stage: 'file_cache', durationMs: 0, cacheHit: !!existing.file, shared: !existing.file })
      entries.delete(key)
      entries.set(key, existing)
      if (owner) existing.owners.add(owner)
      else existing.anonymous = true
      return existing.promise
    }
    prune(undefined, 1)
    if (entries.size >= maxEntries) return Promise.reject(new Error('图片数量达到预算，请稍后重试'))
    const turn = generation
    recordPerformance({ stage: 'file_cache', durationMs: 0, cacheHit: false })
    const entry: Entry = { promise: Promise.resolve(''), owners: new Set(owner ? [owner] : []), cancellation: createFileCancellation(), anonymous: !owner }
    entry.promise = load(entry.cancellation.signal).then(file => {
      if (turn !== generation || entry.cancellation.signal.aborted) {
        remove(file.path)
        throw new Error('资源范围已改变')
      }
      entry.file = file
      prune(entry)
      const bytes = [...entries.values()].reduce((total, item) => total + (item.file?.bytes ?? 0), 0)
      if (bytes > maxBytes) {
        remove(file.path)
        throw new Error('图片缓存达到预算，请稍后重试')
      }
      return file.path
    }).catch(error => {
      if (entries.get(key) === entry) entries.delete(key)
      throw error
    })
    entries.set(key, entry)
    return entry.promise
  }
  function release(owner: object) {
    for (const [key, entry] of entries) {
      entry.owners.delete(owner)
      if (!entry.file && !entry.owners.size && !entry.anonymous) {
        entries.delete(key)
        entry.cancellation.abort()
      }
    }
    prune()
  }
  function clear() {
    generation++
    for (const entry of entries.values()) { entry.cancellation.abort(); if (entry.file) remove(entry.file.path) }
    entries.clear()
  }
  function invalidate(key: string, expectedPath?: string) {
    const entry = entries.get(key)
    if (!entry || (expectedPath !== undefined && entry.file?.path !== expectedPath)) return
    entries.delete(key)
    entry.cancellation.abort()
    if (entry.file) remove(entry.file.path)
  }
  function retain(key: string, path: string, owner: object) {
    const entry = entries.get(key)
    if (!entry?.file || entry.file.path !== path) return false
    entry.owners.add(owner)
    entries.delete(key); entries.set(key, entry)
    return true
  }
  function snapshot() {
    const values = [...entries.values()]
    return { entries: entries.size, bytes: values.reduce((total, entry) => total + (entry.file?.bytes ?? 0), 0),
      pinned: values.filter(entry => entry.owners.size > 0).length, pending: values.filter(entry => !entry.file).length,
      maxEntries, maxBytes }
  }
  return { read, release, clear, invalidate, snapshot, retain }
}
