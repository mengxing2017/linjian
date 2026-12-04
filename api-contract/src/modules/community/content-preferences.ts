import type { Client } from '../../http/client'
import { decodeResource, invalidDocument, type ResourceObject } from '../../http/protocol'
import { schoolPath } from '../schools/path'
import { pageQuery } from './query'

export type ContentTarget = 'post' | 'comment'
export interface ContentPreference {
  id: string
  school_id: string
  target_type: ContentTarget
  target_id: string
  disliked: boolean
  created_at?: string
  available?: boolean
}
export interface PersonallyHiddenContent {
  state: 'personally_hidden'
  school_id: string
  target_type: ContentTarget
  target_id: string
}
export type ContentRead<T> = { state: 'available'; content: T } | PersonallyHiddenContent

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** A successful, minimal hidden-content resource is distinct from a permission failure. */
export class ContentHiddenError extends Error {
  readonly code = 'personally_hidden'
  constructor(public readonly schoolId: string, public readonly targetType: ContentTarget, public readonly targetId: string) {
    super(targetType === 'post' ? '你已屏蔽此帖子' : '你已屏蔽此评论')
    this.name = 'ContentHiddenError'
  }
}
export function isContentHidden(error: unknown): error is ContentHiddenError {
  return error instanceof ContentHiddenError
}

export function checkPersonallyHidden(resource: ResourceObject | ResourceObject[] | null, school: string, type: ContentTarget, id: string): void {
  if (!resource || Array.isArray(resource) || resource.type !== 'personally-hidden-content') return
  const value = decodeResource(resource)
  if (value.target_type !== type) return
  if (value.id !== id || value.target_id !== id || !uuid(id) || value.school_id !== school || value.target_type !== type ||
    value.state !== 'personally_hidden' || Object.keys(value).some(key => !['id', 'school_id', 'target_type', 'target_id', 'state'].includes(key))) return invalidDocument()
  throw new ContentHiddenError(school, type, id)
}

export function readContentPreference(resource: ResourceObject, school: string, type: ContentTarget, id?: string): ContentPreference {
  const value = decodeResource(resource)
  if (resource.type !== 'content-preferences' || !uuid(value.id) || value.school_id !== school || value.target_type !== type ||
    !uuid(value.target_id) || (id !== undefined && value.target_id !== id) || typeof value.disliked !== 'boolean' ||
    (value.created_at !== undefined && (typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at)))) ||
    (value.available !== undefined && typeof value.available !== 'boolean') ||
    Object.keys(value).some(key => !['id', 'school_id', 'target_type', 'target_id', 'disliked', 'created_at', 'available'].includes(key))) return invalidDocument()
  return value as unknown as ContentPreference
}

export function createContentPreferencesClient(client: Client) {
  const path = (school: string, type: ContentTarget, id: string) => {
    if (!['post', 'comment'].includes(type) || !uuid(id)) throw new Error('内容目标无效')
    return `${schoolPath(school)}/${type === 'post' ? 'posts' : 'comments'}/${encodeURIComponent(id)}/content-preference`
  }
  return {
    async contentPreference(school: string, type: ContentTarget, id: string): Promise<ContentPreference> {
      const document = await client.requestDocument(path(school, type, id))
      if (!document.data || Array.isArray(document.data)) return invalidDocument()
      return readContentPreference(document.data, school, type, id)
    },
    async setContentPreference(school: string, type: ContentTarget, id: string, disliked: boolean): Promise<void> {
      if (typeof disliked !== 'boolean') throw new Error('不喜欢状态无效')
      const document = await client.requestDocument(path(school, type, id), disliked ? 'PUT' : 'DELETE', disliked ? { disliked: true } : undefined)
      if (!disliked) {
        if (document.data !== null) return invalidDocument()
        return
      }
      if (!document.data || Array.isArray(document.data)) return invalidDocument()
      if (!readContentPreference(document.data, school, type, id).disliked) return invalidDocument()
    },
    async contentPreferences(school: string, type: ContentTarget, page = 1) {
      if (!['post', 'comment'].includes(type)) throw new Error('内容目标无效')
      const document = await client.requestDocument(`${schoolPath(school)}/me/content-preferences?target_type=${type}&${pageQuery(page, 30)}`)
      if (!Array.isArray(document.data)) return invalidDocument()
      const items = document.data.map(resource => readContentPreference(resource, school, type))
      if (items.some(item => !item.disliked) || new Set(items.map(item => item.id)).size !== items.length || new Set(items.map(item => item.target_id)).size !== items.length) return invalidDocument()
      return { items, page: document.meta?.page }
    },
  }
}
