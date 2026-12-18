export function createDisplaySnapshots<T>(key: string, maxAge: number, valid: (value: unknown) => value is T, limit = 1) {
  type Entry = { scope: string; savedAt: number; value: T }
  function entries(): Entry[] {
    try {
      const value: unknown = uni.getStorageSync(key)
      if (!Array.isArray(value)) return []
      return value.slice(0, limit).filter((entry): entry is Entry => !!entry && typeof entry.scope === 'string'
        && typeof entry.savedAt === 'number' && Number.isFinite(entry.savedAt) && Date.now() >= entry.savedAt
        && Date.now() - entry.savedAt < maxAge && valid(entry.value))
    } catch { return [] }
  }
  function store(value: Entry[]) { try { uni.setStorageSync(key, value) } catch { return } }
  return {
    read: (scope: string) => entries().find(entry => entry.scope === scope),
    write(scope: string, value: T) {
      if (scope && valid(value)) store([{ scope, savedAt: Date.now(), value }, ...entries().filter(entry => entry.scope !== scope)].slice(0, limit))
    },
    clear(scope?: string) { store(scope === undefined ? [] : entries().filter(entry => entry.scope !== scope)) },
  }
}

export function displayDenied(error: unknown) {
  return !!error && typeof error === 'object' && (
    ('status' in error && [401, 403, 404, 410].includes(Number(error.status))) ||
    ('code' in error && error.code === 'school_unavailable'))
}
