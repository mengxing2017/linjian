import type { Cancellation, Client } from '../../http/client'
import { decodeResource, invalidDocument, object } from '../../http/protocol'
import { schoolPath } from '../schools/path'

export type EmojiSegment = { type: 'text'; text: string } | { type: 'emoji'; id: string; fallback: string }

export function isEmojiSegments(value: unknown): value is EmojiSegment[] {
  return Array.isArray(value) && value.length <= 20000 && value.every(item => object(item) && (
    item.type === 'text' ? typeof item.text === 'string' : item.type === 'emoji' &&
    typeof item.id === 'string' && /^[a-z0-9_+-]{1,80}$/.test(item.id) &&
    typeof item.fallback === 'string' && /^:[a-zA-Z0-9_+-]{1,200}:$/.test(item.fallback)
  ))
}

/** Additive, sparse read fields: absent for unmodified plain text and older servers. */
export function validEmojiFields(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(validEmojiFields)
  if (!object(value)) return true
  return Object.entries(value).every(([key, child]) => key === 'row_labels_segments'
    ? Array.isArray(child) && child.every(isEmojiSegments) : key.endsWith('_segments')
    ? isEmojiSegments(child) : !object(child) && !Array.isArray(child) || validEmojiFields(child))
}

export function createEmojiClient(client: Client) {
  return {
    async preview(school: string, content: string, signal?: Cancellation) {
      const document = await client.requestDocument(`${schoolPath(school)}/emoji-previews`, 'POST', { content }, signal)
      if (!document.data || Array.isArray(document.data) || document.data.type !== 'emoji-previews' || document.data.id !== school) return invalidDocument()
      const value = decodeResource(document.data)
      if (!isEmojiSegments(value.segments)) return invalidDocument()
      return value.segments
    },
  }
}
