import catalog from './catalog.json'
import { splitGraphemes, graphemeSegments } from 'unicode-segmenter/grapheme'
import { isEmojiPresentation, isExtendedPictographic } from 'unicode-segmenter/emoji'

export type Segment = { type: 'text'; text: string } | { type: 'emoji'; id: string; fallback: string }
export const platformEmoji = catalog
export const emojiById = new Map(catalog.map(item => [item.id, item]))
const byUnicode = new Map(catalog.map(item => [item.unicode, item]))
byUnicode.set('❤', byUnicode.get('❤️')!)
byUnicode.set('✌', byUnicode.get('✌️')!)
export function validSegments(value: unknown): value is Segment[] {
  return Array.isArray(value) && value.every(part => part && typeof part === 'object' && (
    part.type === 'text' ? typeof part.text === 'string' : part.type === 'emoji' &&
    typeof part.id === 'string' && typeof part.fallback === 'string' && /^:[a-zA-Z0-9_+-]+:$/.test(part.fallback)
  ))
}
/** Safe old-server/offline fallback: never use OS glyphs for unknown emoji. */
export function localSegments(text: string): Segment[] {
  const result: Segment[] = []
  let plain = ''
  for (const cluster of splitGraphemes(text)) {
    const emoji = byUnicode.get(cluster)
    if (emoji) {
      if (plain) { result.push({ type: 'text', text: plain }); plain = '' }
      result.push({ type: 'emoji', id: emoji.id, fallback: emoji.fallback })
    } else if (!cluster.includes('\ufe0e') && (Array.from(cluster).some(c => isEmojiPresentation(c.codePointAt(0)!) || isExtendedPictographic(c.codePointAt(0)!) && cluster.includes('\ufe0f')) || cluster.includes('\u20e3'))) {
      plain += `:emoji_u${Array.from(cluster, c => c.codePointAt(0)!.toString(16).toUpperCase()).join('_')}:`
    } else plain += cluster
  }
  if (plain) result.push({ type: 'text', text: plain })
  return result
}
export function displaySegments(text: unknown, segments?: unknown): Segment[] {
  return validSegments(segments) ? segments.flatMap(part => part.type === 'text' ? localSegments(part.text) : [part]) : localSegments(typeof text === 'string' ? text : '')
}
export function plainDisplay(text: unknown, segments?: unknown) {
  return displaySegments(text, segments).map(item => item.type === 'text' ? item.text : item.fallback).join('')
}
export function textExcerpt(text: string, limit: number, ellipsis = true) {
  if (Array.from(text).length <= limit) return text
  let result = '', count = 0
  for (const cluster of splitGraphemes(text)) {
    const size = Array.from(cluster).length
    if (count + size > limit) break
    result += cluster; count += size
  }
  return result + (ellipsis ? '…' : '')
}
/** Selection offsets are UTF-16, quotas are Unicode scalar values. */
export function insertEmoji(value: string, unicode: string, start: number, end: number, limit: number) {
  start = Math.max(0, Math.min(value.length, Number.isFinite(start) ? start : value.length))
  end = Math.max(start, Math.min(value.length, Number.isFinite(end) ? end : start))
  const collapsed = start === end
  for (const part of graphemeSegments(value)) {
    const boundary = part.index + part.segment.length
    if (part.index < start && start < boundary) start = part.index
    if (part.index < end && end < boundary) end = boundary
  }
  if (collapsed) end = start
  const text = value.slice(0, start) + unicode + value.slice(end)
  return Array.from(text.trim()).length <= limit ? { text, cursor: start + unicode.length } : undefined
}
