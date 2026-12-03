import { recordPerformance } from '../../shared/performance'
import type { HomeMenuTag } from './api'

export interface TagSnapshot { id: string; name: string }
export interface PublishTags {
  selected: TagSnapshot[]
  retained: string[]
  unresolved: string[]
}
export const emptyPublishTags = (): PublishTags => ({ selected: [], retained: [], unresolved: [] })
export const MAX_RESTORED_TAGS = 100
const MAX_TAG_TEXT = 32768, MAX_TAG_NAME = 256
function validateRaw(value: unknown) {
  if ((typeof value === 'string' && value.length > MAX_TAG_TEXT) || (Array.isArray(value) && value.length > MAX_RESTORED_TAGS))
    throw new Error('草稿标签数据过多，请先核对草稿；原草稿已保留')
}
const names = (value: unknown): string[] => {
  validateRaw(value)
  const rows = typeof value === 'string' ? value.split(/[,，]/) : Array.isArray(value) ? value : []
  validateRaw(rows)
  const result = new Set<string>()
  for (const row of rows) {
    if (typeof row !== 'string') continue
    if (row.length > MAX_TAG_NAME) throw new Error('草稿标签名称过长，请先核对草稿；原草稿已保留')
    const name = row.trim()
    if (name) result.add(name)
  }
  return [...result]
}
function catalogIndex(candidates: HomeMenuTag[]) {
  const byName = new Map<string, HomeMenuTag | null>(), byId = new Map<string, HomeMenuTag>()
  for (const tag of candidates) {
    byName.set(tag.name, byName.has(tag.name) ? null : tag)
    if (!byId.has(tag.id)) byId.set(tag.id, tag)
  }
  return { byName, byId }
}
function classify(name: string, index: ReturnType<typeof catalogIndex>, original: Set<string>, result: PublishTags) {
  const match = index.byName.get(name)
  if (match) result.selected.push({ id: match.id, name })
  else if (original.has(name)) result.retained.push(name)
  else result.unresolved.push(name)
}
export function matchPublishTags(value: unknown, candidates: HomeMenuTag[], original: string[] = []): PublishTags {
  const result = emptyPublishTags(), index = catalogIndex(candidates), originals = new Set(original)
  for (const name of names(value)) classify(name, index, originals, result)
  return result
}
function restoreTags(draft: Record<string, unknown>, candidates: HomeMenuTag[], original: string[]): PublishTags {
  const saved = draft.tag_selection
  if (!saved || typeof saved !== 'object') return matchPublishTags(draft.tags, candidates, original)
  const value = saved as Record<string, unknown>
  validateRaw(value.selected)
  const selected = Array.isArray(value.selected) ? value.selected : []
  const retained = names(value.retained), unresolved = names(value.unresolved)
  if (selected.length + retained.length + unresolved.length > MAX_RESTORED_TAGS) throw new Error('草稿标签数据过多，请先核对草稿；原草稿已保留')
  const result = emptyPublishTags(), index = catalogIndex(candidates), originals = new Set(original)
  for (const item of selected) {
    if (!item || typeof item !== 'object' || typeof item.name !== 'string') continue
    const [name] = names([item.name])
    if (!name) continue
    const candidate = index.byId.get(item.id)
    if (candidate?.name === name) result.selected.push({ id: candidate.id, name })
    else if (originals.has(name)) result.retained.push(name)
    else result.unresolved.push(name)
  }
  for (const name of retained) classify(name, index, originals, result)
  const ids = new Set<string>()
  result.selected = result.selected.filter(tag => { if (ids.has(tag.id)) return false; ids.add(tag.id); return true })
  const selectedNames = new Set(result.selected.map(tag => tag.name))
  result.retained = [...new Set(result.retained)].filter(name => !selectedNames.has(name))
  result.unresolved = [...new Set([...result.unresolved, ...unresolved])]
  return result
}
export function restorePublishTags(draft: Record<string, unknown>, candidates: HomeMenuTag[], original: string[]): PublishTags {
  const started = Date.now()
  try { return restoreTags(draft, candidates, original) }
  finally { recordPerformance({ stage: 'tag_restore', durationMs: Date.now() - started, count: candidates.length }) }
}
export const publishTagNames = (value: PublishTags) => [...value.selected.map(tag => tag.name), ...value.retained]
export function publishTagInput(value: PublishTags) {
  if (value.unresolved.length) throw new Error('请先确认移除待处理的旧草稿标签')
  const tags = publishTagNames(value)
  if (tags.length > 10) throw new Error('最多选择 10 个标签')
  return { tags, candidate_tag_ids: value.selected.map(tag => tag.id) }
}
export function publishTagDraft(value: PublishTags) {
  return { schema_version: 3, tags: [...publishTagNames(value), ...value.unresolved].join(','), tag_selection: value }
}
