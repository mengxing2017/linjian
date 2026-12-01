export function createResourceCache<T>(ttlMs = 15000) {
  const entries = new Map<string, { promise: Promise<T>; expires: number }>()
  let generation = 0
  function read(key: string, load: () => Promise<T>, force = false): Promise<T> {
    const existing = entries.get(key)
    if (existing && (!Number.isFinite(existing.expires) || (!force && Date.now() < existing.expires))) return existing.promise
    const turn = generation
    const entry: { promise: Promise<T>; expires: number } = { promise: Promise.resolve(undefined as T), expires: Infinity }
    entry.promise = load().then(value => {
      if (turn !== generation) throw new Error('资源范围已改变')
      entry.expires = Date.now() + ttlMs
      return value
    }).catch(cause => {
      if (entries.get(key) === entry) entries.delete(key)
      throw cause
    })
    entries.set(key, entry)
    return entry.promise
  }
  return { read, clear() { generation++; entries.clear() } }
}
