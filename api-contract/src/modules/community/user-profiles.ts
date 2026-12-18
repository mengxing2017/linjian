import type { Cancellation, Client } from '../../http/client'
import { decodeResource, invalidDocument, object, type ResourceObject } from '../../http/protocol'
import { schoolPath } from '../schools/path'
import { pageQuery } from './query'
import { normalizePostSearch } from './post-search'
import { readPostSummaryItem } from './validation'
import { validAuthorAvatar } from './author-avatar'
import { validFoldedContent } from './folded-content'
import { validEmojiFields, type EmojiSegment } from './emoji'

export type LikesVisibility = 'private' | 'public'
export interface UserProfileStats {
  post_count: number
  collection_count: number
  received_like_count: number
  received_collect_count: number
  following_count: number
  follower_count: number
}
export interface UserRelation {
  id: string
  school_id: string
  nickname: string
  avatar_url: string | null
  avatar_version: string | null
  following: boolean
  followed_by: boolean
  can_follow: boolean
}
export interface UserProfile {
  id: string
  school_id: string
  nickname: string
  school_name: string
  avatar_url: string | null
  avatar_version: string | null
  verification_badges?: ('student' | 'merchant')[]
  stats: UserProfileStats
  viewer: {
    is_self: boolean
    following: boolean
    followed_by: boolean
    can_follow: boolean
    can_view_likes: boolean
    likes_visibility: LikesVisibility
  }
  preference_revision?: number
}
export type UserProfileComment = VisibleUserProfileComment | import('./folded-content').PersonallyHiddenComment
export interface VisibleUserProfileComment {
  state?: 'available'
  id: string
  school_id: string
  post_id: string
  author_id: string
  author_name: string
  author_avatar_url?: string | null
  author_avatar_version?: string | null
  content: string
  content_segments?: EmojiSegment[] | null
  created_at: string
  audit_status: 'pending' | 'approved' | 'rejected'
  parent_id: string | null
  revision?: number
  can_open_post: boolean
  post: { id: string; title: string; excerpt: string; title_segments?: EmojiSegment[] | null; excerpt_segments?: EmojiSegment[] | null }
}

const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const uuid = (value: unknown): value is string => typeof value === 'string' && new RegExp(`^${uuidPattern}$`, 'i').test(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const visibility = (value: unknown) => value === 'private' || value === 'public'
const avatarPattern = new RegExp(`^/api/v1/schools/(${uuidPattern})/community-users/(${uuidPattern})/avatar\\?v=(${uuidPattern}|student-v1-(?:0[1-9]|[12][0-9]|30))$`, 'i')

export function isCommunityUserAvatarPath(value: unknown): value is string {
  return typeof value === 'string' && avatarPattern.test(value)
}
function avatar(value: Record<string, unknown>, school: string) {
  if (value.avatar_url === null) return value.avatar_version === null
  if (!isCommunityUserAvatarPath(value.avatar_url)) return false
  const match = avatarPattern.exec(value.avatar_url)
  return !!match && match[1] === school && match[2] === value.id && match[3] === value.avatar_version
}
function safeIdentity(value: Record<string, unknown>, school: string) {
  return uuid(value.id) && value.school_id === school && typeof value.nickname === 'string' && avatar(value, school)
}
export function readUserProfile(resource: ResourceObject | ResourceObject[] | null, school: string, user?: string): UserProfile {
  if (!resource || Array.isArray(resource) || resource.type !== 'community-user-profiles') return invalidDocument()
  const value = decodeResource(resource)
  const stats = value.stats, viewer = value.viewer
  if (!safeIdentity(value, school) || (user !== undefined && value.id !== user) || typeof value.school_name !== 'string' || !object(stats) || !object(viewer) ||
      ['post_count', 'collection_count', 'received_like_count', 'received_collect_count', 'following_count', 'follower_count'].some(key => !count(stats[key])) ||
      ['is_self', 'following', 'followed_by', 'can_follow', 'can_view_likes'].some(key => typeof viewer[key] !== 'boolean') || !visibility(viewer.likes_visibility) ||
      (viewer.is_self ? !count(value.preference_revision) || !viewer.can_view_likes || viewer.can_follow : value.preference_revision !== undefined) ||
      (!viewer.is_self && viewer.can_view_likes !== (viewer.likes_visibility === 'public')) ||
      Object.keys(value).some(key => !['id', 'school_id', 'nickname', 'school_name', 'avatar_url', 'avatar_version', 'stats', 'viewer', 'preference_revision'].includes(key))) return invalidDocument()
  return value as unknown as UserProfile
}
function readRelation(resource: ResourceObject, school: string): UserRelation {
  const value = decodeResource(resource)
  if (resource.type !== 'community-user-relations' || !safeIdentity(value, school) || ['following', 'followed_by', 'can_follow'].some(key => typeof value[key] !== 'boolean')) return invalidDocument()
  return value as unknown as UserRelation
}
function readComment(resource: ResourceObject, school: string, user: string): UserProfileComment {
  const value = decodeResource(resource), post = value.post
  if (resource.type === 'personally-hidden-comments') {
    if (!validFoldedContent(value, school, 'comment') || value.author_id !== user) return invalidDocument()
    return value as unknown as UserProfileComment
  }
  if (resource.type !== 'community-user-comments' || !uuid(value.id) || value.school_id !== school || !uuid(value.post_id) || value.author_id !== user ||
      typeof value.author_name !== 'string' || typeof value.content !== 'string' || !validEmojiFields(value) || !validAuthorAvatar(value, school, 'comments') ||
      typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at)) ||
      !['pending', 'approved', 'rejected'].includes(String(value.audit_status)) || !(value.parent_id === null || uuid(value.parent_id)) ||
      (value.revision !== undefined && (!count(value.revision) || value.revision === 0)) ||
      value.can_open_post !== true || !object(post) || post.id !== value.post_id || typeof post.title !== 'string' || typeof post.excerpt !== 'string' ||
      Array.from(post.title).length > 80 || Array.from(post.excerpt).length > 80 || !validEmojiFields(post)) return invalidDocument()
  return value as unknown as UserProfileComment
}

export function createUserProfilesClient(client: Client) {
  const base = (school: string, user: string) => {
    if (!uuid(school) || !uuid(user)) throw new Error('主页参数无效')
    return `${schoolPath(school)}/community-users/${user}`
  }
  const query = (page: number, pageSize: number) => {
    if (pageSize > 50) throw new Error('每页最多 50 条')
    return pageQuery(page, pageSize)
  }
  const posts = async (school: string, user: string, kind: 'posts' | 'liked-posts', page = 1, signal?: Cancellation) => {
    const document = await client.requestDocument(`${base(school, user)}/${kind}?${query(page, 20)}`, 'GET', undefined, signal)
    if (!Array.isArray(document.data)) return invalidDocument()
    const items = document.data.map(resource => readPostSummaryItem(resource, school))
    if (kind === 'posts' && items.some(item => item.author_id !== user)) return invalidDocument()
    return { items, page: document.meta?.page }
  }
  return {
    async userProfile(school: string, user: string, signal?: Cancellation) {
      const document = await client.requestDocument(base(school, user), 'GET', undefined, signal)
      const profile = readUserProfile(document.data, school, user)
      const badges = document.meta?.verification_badges
      if (badges === undefined) return profile
      if (!Array.isArray(badges) || !badges.every(value => value === 'student' || value === 'merchant')) return invalidDocument()
      return { ...profile, verification_badges: badges as ('student' | 'merchant')[] }
    },
    userPosts: (school: string, user: string, page = 1, signal?: Cancellation) => posts(school, user, 'posts', page, signal),
    userLikedPosts: (school: string, user: string, page = 1, signal?: Cancellation) => posts(school, user, 'liked-posts', page, signal),
    async userComments(school: string, user: string, page = 1, signal?: Cancellation) {
      const document = await client.requestDocument(`${base(school, user)}/comments?${query(page, 20)}`, 'GET', undefined, signal)
      if (!Array.isArray(document.data)) return invalidDocument()
      return { items: document.data.map(resource => readComment(resource, school, user)), page: document.meta?.page }
    },
    async userRelations(school: string, user: string, kind: 'following' | 'followers', page = 1, search = '', signal?: Cancellation) {
      if (!['following', 'followers'].includes(kind)) throw new Error('关系分类无效')
      const document = await client.requestDocument(`${base(school, user)}/${kind}?${query(page, 20)}&search=${encodeURIComponent(normalizePostSearch(search))}`, 'GET', undefined, signal)
      if (!Array.isArray(document.data)) return invalidDocument()
      return { items: document.data.map(resource => readRelation(resource, school)), page: document.meta?.page }
    },
    async setProfilePreferences(school: string, likes_visibility: LikesVisibility, revision: number) {
      if (!uuid(school) || !visibility(likes_visibility) || !count(revision)) throw new Error('主页偏好参数无效')
      const document = await client.requestDocument(`${schoolPath(school)}/community-users/me/preferences`, 'PATCH', { likes_visibility, revision })
      return readUserProfile(document.data, school)
    },
    userAvatar(path: string, signal?: Cancellation) {
      if (!isCommunityUserAvatarPath(path)) throw new Error('用户主页头像地址无效')
      return client.requestBinary(path, signal)
    },
  }
}
