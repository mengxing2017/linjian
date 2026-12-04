import { textExcerpt } from '@linjian/emoji-data'
/** Normalize controls/whitespace while retaining at most limit Unicode code points. */
export function commentExcerpt(value: string, limit = 80) {
  const cleaned = Array.from(value, character => { const code = character.codePointAt(0)!; return code < 32 || code >= 127 && code <= 159 ? ' ' : character }).join('').replace(/\s+/g, ' ').trim()
  return textExcerpt(cleaned, limit, false)
}
