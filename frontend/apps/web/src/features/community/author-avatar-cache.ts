import { communityApi } from './api'

type Entry = {
  controller: AbortController
  owners: number
  objectUrl: string
  ready: Promise<string>
}
const entries = new Map<string, Entry>()

/** Only live viewers own avatar bytes; the last viewer releases both request and URL. */
export function acquireAuthorAvatar(key: string, source: string) {
  let entry = entries.get(key)
  if (!entry) {
    const controller = new AbortController()
    const created: Entry = { controller, owners: 0, objectUrl: '', ready: Promise.resolve('') }
    created.ready = Promise.resolve().then(() => communityApi.authorAvatar(source, controller.signal)).then(bytes => {
      if (controller.signal.aborted) return ''
      const objectUrl = URL.createObjectURL(new Blob([bytes]))
      created.objectUrl = objectUrl
      return objectUrl
    })
    entries.set(key, created)
    entry = created
  }
  entry.owners++
  const owned = entry
  let released = false
  return {
    ready: owned.ready,
    release() {
      if (released) return
      released = true
      if (--owned.owners === 0) {
        owned.controller.abort()
        if (owned.objectUrl) URL.revokeObjectURL(owned.objectUrl)
        if (entries.get(key) === owned) entries.delete(key)
      }
    },
  }
}
