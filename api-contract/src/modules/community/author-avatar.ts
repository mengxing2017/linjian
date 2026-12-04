import type { Cancellation, Client } from '../../http/client'

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const defaultPath = /^\/api\/v1\/miniapp\/default-avatar-assets\/student-v1-(?:0[1-9]|[12][0-9]|30)$/
const contentPath = new RegExp(`^/api/v1/schools/(${uuid})/(posts|comments)/(${uuid})/author-avatar\\?v=(${uuid})$`, 'i')

/** Only backend-projected community or versioned default resources are readable. */
export function isAuthorAvatarPath(path: unknown): path is string {
  return typeof path === 'string' && (defaultPath.test(path) || contentPath.test(path))
}

/** Missing fields remain compatible with pre-avatar community projections. */
export function validAuthorAvatar(value: Record<string, unknown>, school: string, kind: 'posts' | 'comments'): boolean {
  const url = value.author_avatar_url, version = value.author_avatar_version
  if (version !== undefined && version !== null && (typeof version !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(version))) return false
  if (url === undefined || url === null) return version === undefined || version === null
  if (!isAuthorAvatarPath(url)) return false
  const match = contentPath.exec(url)
  if (match) return match[1] === school && match[2] === kind && match[3] === value.id && (version === undefined || version === match[4])
  return version === undefined || url.endsWith(`/${version}`)
}

export function createAuthorAvatarClient(client: Client) {
  return {
    authorAvatar(path: string, signal?: Cancellation) {
      if (!isAuthorAvatarPath(path)) throw new Error('社区头像地址无效')
      return client.requestBinary(path, signal)
    },
  }
}
