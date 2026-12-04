import { textExcerpt } from '@linjian/emoji-data'
export const DRAFT_TITLE_LIMIT = 200
export const DRAFT_CONTENT_LIMIT = 20000

export function editorText(value: string, limit: number) {
  return textExcerpt(value, limit, false)
}

export function draftWithinLimits(title: string, content: string) {
  return editorText(title, DRAFT_TITLE_LIMIT).length === title.length &&
    editorText(content, DRAFT_CONTENT_LIMIT).length === content.length
}
