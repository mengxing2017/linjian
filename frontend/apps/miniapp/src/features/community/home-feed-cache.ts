import type { PostSummary, PostSummaryItem } from './api'

const key = 'linjian:miniapp:home-feed:v1'
const maxAge = 15 * 60 * 1000
const maxPosts = 10

interface Snapshot {
  user: string
  school: string
  savedAt: number
  items: PostSummary[]
  more: boolean
}

function isCacheable(value: unknown, school: string): value is PostSummary {
  if (!value || typeof value !== 'object') return false
  const post = value as Record<string, unknown>
  return post.school_id === school && typeof post.id === 'string' && !!post.id &&
    (post.state === undefined || post.state === 'available') &&
    (post.audience === undefined || post.audience === 'public') &&
    post.audit_status === 'approved' && post.visibility === 'visible' &&
    typeof post.excerpt === 'string' && typeof post.title === 'string' &&
    Array.isArray(post.tags) && post.tags.every(tag => typeof tag === 'string') &&
    Array.isArray(post.image_previews) && post.image_previews.every(image => image && typeof image.url === 'string' && typeof image.asset_id === 'string')
}

function readSnapshot(): Snapshot | undefined {
  try {
    const value: unknown = uni.getStorageSync(key)
    if (!value || typeof value !== 'object') return
    const { user, school, items, more, savedAt } = value as Partial<Snapshot>
    if (typeof user !== 'string' || typeof school !== 'string' || !Array.isArray(items) ||
        typeof more !== 'boolean' || typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return
    const age = Date.now() - savedAt
    if (age < 0 || age >= maxAge) return
    return { user, school, more, savedAt, items: items.slice(0, maxPosts).filter(post => isCacheable(post, school)) }
  } catch { return }
}

export function readHomeFeed(user: string, school: string) {
  const snapshot = readSnapshot()
  if (snapshot?.user === user && snapshot.school === school) return snapshot
}

export function writeHomeFeed(user: string, school: string, items: PostSummaryItem[], more: boolean) {
  try {
    uni.setStorageSync(key, { user, school, items: items.filter(post => isCacheable(post, school)).slice(0, maxPosts), more, savedAt: Date.now() })
  } catch { return }
}

export function forgetHomeFeedPost(school: string, id: string) {
  const snapshot = readSnapshot()
  if (!snapshot || snapshot.school !== school || !snapshot.items.some(post => post.id === id)) return
  try { uni.setStorageSync(key, { ...snapshot, items: snapshot.items.filter(post => post.id !== id) }) }
  catch { return }
}

export function clearHomeFeed() {
  try { uni.removeStorageSync(key) }
  catch { return }
}
