import { useEffect, useRef, useState } from 'react'
import { Button } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { communityApi, foldedPost, isPersonallyHidden, type PostListItem } from './api'
import { useOperationScope } from '../../shared/use-operation-scope'

type Target = 'post' | 'comment'
const key = (type: Target, id: string) => `${type}:${id}`
interface PreferenceEvent { scope: string; type: Target; id: string; disliked: boolean }
const listeners = new Set<(event: PreferenceEvent) => void>()
const publish = (event: PreferenceEvent) => listeners.forEach(listener => listener(event))

export function maskPreference(value: unknown, school: string, type: Target, id: string): unknown {
  if (Array.isArray(value)) return value.map(item => maskPreference(item, school, type, id))
  if (!value || typeof value !== 'object') return value
  const item = value as Record<string, unknown>
  if (item.id === id && item.school_id === school && !isPersonallyHidden(item)) {
    if (type === 'post' && typeof item.author_name === 'string' && !item.post_id)
      return foldedPost(item as unknown as Exclude<PostListItem, { state: 'personally_hidden' }>)
    if (type === 'comment' && typeof item.post_id === 'string') return {
      id, school_id: school, post_id: item.post_id, parent_id: item.parent_id, root_id: item.root_id,
      author_id: item.author_id, author_name: item.author_name,
      author_avatar_url: item.author_avatar_url, author_avatar_version: item.author_avatar_version,
      state: 'personally_hidden', target_type: type, target_id: id,
    }
  }
  if (type === 'comment' && item.id === id && item.state === 'available') return { id, state: 'personally_hidden' }
  return Object.fromEntries(Object.entries(item).map(([name, nested]) => [name, maskPreference(nested, school, type, id)]))
}

export function useContentPreferences(school: string, userId: string) {
  const cache = useQueryClient()
  const capture = useOperationScope(`${school}:${userId}`)
  const [states, setStates] = useState<Record<string, boolean>>({})
  const [pending, setPending] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [unconfirmed, setUnconfirmed] = useState<string[]>([])
  const retries = useRef(new Map<string, boolean>())
  const running = useRef(new Set<string>())
  const scope = useRef(`${school}:${userId}`)
  const currentScope = `${school}:${userId}`
  useEffect(() => {
    const receive = (event: PreferenceEvent) => {
      if (event.scope === currentScope) setStates(items => ({ ...items, [key(event.type, event.id)]: event.disliked }))
    }
    listeners.add(receive)
    return () => { listeners.delete(receive) }
  }, [currentScope])
  if (scope.current !== currentScope) {
    scope.current = currentScope
    running.current = new Set()
    retries.current = new Map()
    setStates({}); setPending([]); setErrors({}); setUnconfirmed([])
  }
  function mask(type: Target, id: string) {
    cache.setQueriesData({ queryKey: ['business', school] }, value => maskPreference(value, school, type, id))
    if (type === 'post') cache.removeQueries({ predicate: query => query.queryKey[0] === 'business' && query.queryKey[1] === school && ['comment-threads', 'comment-context', 'comment-replies'].includes(String(query.queryKey[2])) })
  }
  async function set(type: Target, id: string, disliked: boolean) {
    const target = key(type, id)
    if (running.current.has(target)) return
    const active = capture(), requests = running.current
    requests.add(target)
    retries.current.set(target, disliked)
    setPending(items => [...items, target])
    setErrors(items => ({ ...items, [target]: '' }))
    let committed = false
    try {
      await cache.cancelQueries({ queryKey: ['business', school] })
      if (!active()) return
      await communityApi.setContentPreference(school, type, id, disliked).catch(async cause => {
        if (!cause || typeof cause !== 'object' || !('status' in cause) || cause.status !== 0) throw cause
        const state = await communityApi.contentPreference(school, type, id).catch(() => undefined)
        if (!state) throw cause
        if (state.disliked !== disliked) throw new Error('操作未生效，请重试')
      })
      if (!active()) return
      committed = true
      setUnconfirmed(items => items.filter(item => item !== target))
      if (disliked) {
        mask(type, id)
        setStates(items => ({ ...items, [target]: true }))
        publish({ scope: currentScope, type, id, disliked: true })
        await cache.invalidateQueries({ queryKey: ['business', school] })
      } else {
        await cache.refetchQueries({ queryKey: ['business', school], type: 'active' }, { throwOnError: true })
        if (!active()) return
        setStates(items => ({ ...items, [target]: false }))
        publish({ scope: currentScope, type, id, disliked: false })
      }
      if (active()) retries.current.delete(target)
    } catch (cause) {
      if (!active()) return
      if (cause && typeof cause === 'object' && 'status' in cause && [403, 404].includes(Number(cause.status))) {
        await cache.resetQueries({ queryKey: ['business', school] })
        if (!active()) return
      }
      const uncertain = cause && typeof cause === 'object' && 'status' in cause && cause.status === 0
      if (disliked && uncertain) {
        mask(type, id)
        setStates(items => ({ ...items, [target]: true }))
        publish({ scope: currentScope, type, id, disliked: true })
        setUnconfirmed(items => [...items.filter(item => item !== target), target])
      }
      setErrors(items => ({ ...items, [target]: committed ? '已取消屏蔽，内容重新核对失败，请重试' : uncertain ? '屏蔽结果待确认，内容暂不展示，请重试' : `操作失败：${cause instanceof Error ? cause.message : '请重试'}` }))
    } finally {
      requests.delete(target)
      if (active()) setPending(items => items.filter(item => item !== target))
    }
  }
  return {
    set,
    retry: (type: Target, id: string) => set(type, id, retries.current.get(key(type, id)) ?? false),
    uncertain: (type: Target, id: string) => unconfirmed.includes(key(type, id)),
    failure: (type: Target, id: string) => errors[key(type, id)] ?? '',
    hidden: (type: Target, id: string) => states[key(type, id)] === true,
    busy: (type: Target, id: string) => pending.includes(key(type, id)),
  }
}
export type ContentPreferences = ReturnType<typeof useContentPreferences>

export function HiddenContent({ type, id, preferences }: { type: Target; id: string; preferences: ContentPreferences }) {
  return <div className="community-content-hidden" role="status">
    <span>{preferences.uncertain(type, id) ? '屏蔽结果待确认' : `该${type === 'post' ? '帖子' : '评论'}已被你屏蔽`}</span>
    {!preferences.uncertain(type, id) && <Button type="text" disabled={preferences.busy(type, id)} onClick={() => void preferences.set(type, id, false)}>取消屏蔽</Button>}
    {preferences.failure(type, id) && <span role="alert">{preferences.failure(type, id)}<Button disabled={preferences.busy(type, id)} onClick={() => void preferences.retry(type, id)}>重试核对</Button></span>}
  </div>
}
