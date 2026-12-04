import { useEffect, useRef, useState } from 'react'
import { Button } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { communityApi } from './api'
import { useOperationScope } from '../../shared/use-operation-scope'

type Target = 'post' | 'comment'
const key = (type: Target, id: string) => `${type}:${id}`
interface PreferenceEvent { scope: string; type: Target; id: string; disliked: boolean }
const listeners = new Set<(event: PreferenceEvent) => void>()
const publish = (event: PreferenceEvent) => listeners.forEach(listener => listener(event))

/** Local masks also cover cached pages and replies while the server read is refreshed. */
export function useContentPreferences(school: string, userId: string, changed?: () => void) {
  const cache = useQueryClient()
  const capture = useOperationScope(`${school}:${userId}`)
  const [states, setStates] = useState<Record<string, boolean>>({})
  const [pending, setPending] = useState<string[]>([])
  const [error, setError] = useState('')
  const [recent, setRecent] = useState<{ type: Target; id: string }>()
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
    setStates({}); setPending([]); setError(''); setRecent(undefined)
  }
  async function set(type: Target, id: string, disliked: boolean) {
    const target = key(type, id)
    if (running.current.has(target)) return
    const active = capture()
    const requests = running.current
    requests.add(target)
    setPending(items => [...items, target])
    setError('')
    const previous = states[target]
    // Cancel before masking so an older page result cannot overwrite this decision.
    await cache.cancelQueries({ queryKey: ['business', school] })
    if (!active()) return
    if (disliked) {
      setStates(items => ({ ...items, [target]: true }))
      publish({ scope: currentScope, type, id, disliked: true })
    }
    let committed = false
    let unresolved = false
    try {
      try {
        await communityApi.setContentPreference(school, type, id, disliked)
        committed = true
      } catch (cause) {
        // A disconnected response may have committed. Reconcile explicit state once.
        const state = await communityApi.contentPreference(school, type, id).catch(() => undefined)
        if (!state) unresolved = true
        if (state?.disliked !== disliked) throw cause
        committed = true
      }
      if (!active()) return
      // Drop cached content before an undo can expose a prior moderation snapshot.
      changed?.()
      await cache.resetQueries({ queryKey: ['business', school] })
      if (!active()) return
      setStates(items => ({ ...items, [target]: disliked }))
      publish({ scope: currentScope, type, id, disliked })
      if (disliked) setRecent({ type, id })
    } catch (cause) {
      if (!active()) return
      if (!committed && !unresolved) {
        setStates(items => ({ ...items, [target]: previous ?? false }))
        publish({ scope: currentScope, type, id, disliked: previous ?? false })
      }
      setError(committed ? '操作已完成，刷新失败，请刷新核对' : `操作未确认：${cause instanceof Error ? cause.message : '请重试'}`)
    } finally {
      requests.delete(target)
      if (active()) setPending(items => items.filter(item => item !== target))
    }
  }
  return {
    set, error, recent,
    hidden: (type: Target, id: string) => states[key(type, id)] === true,
    busy: (type: Target, id: string) => pending.includes(key(type, id)),
  }
}
export type ContentPreferences = ReturnType<typeof useContentPreferences>

export function UndoContentPreference({ preferences }: { preferences: ContentPreferences }) {
  const target = preferences.recent
  if (!target || !preferences.hidden(target.type, target.id)) return null
  return <div className="community-content-hidden" role="status"><span>已不喜欢</span>
    <Button type="text" disabled={preferences.busy(target.type, target.id)} onClick={() => void preferences.set(target.type, target.id, false)}>撤销</Button>
  </div>
}

export function HiddenContent({ type, id, preferences }: { type: Target; id: string; preferences: ContentPreferences }) {
  return <div className="community-content-hidden" role="status">
    <span>你已屏蔽此{type === 'post' ? '帖子' : '评论'}</span>
    <Button type="text" disabled={preferences.busy(type, id)} onClick={() => void preferences.set(type, id, false)}>取消不喜欢</Button>
  </div>
}
