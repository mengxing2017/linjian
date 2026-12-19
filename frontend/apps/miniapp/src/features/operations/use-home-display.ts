import { ref, shallowRef } from 'vue'
import type { Display } from './api'
import { displayDenied } from '../../shared/display-snapshots'

interface Context {
  school: () => string
  user: () => string | undefined
  scope: () => string
  load: (school: string, force: boolean, scope: string) => Promise<Display>
}
export function useHomeDisplay(context: Context) {
  const active = ref(false), entry = ref(0), offset = ref(0), error = ref(''), denied = ref(false)
  const snapshot = shallowRef<Display>()
  let generation = 0, pending: Promise<void> | undefined
  let displayScope = ''
  function show(force = false): Promise<void> {
    const school = context.school(), user = context.user(), scope = context.scope()
    const key = JSON.stringify([scope, user, school])
    if (key !== displayScope) { hide(); displayScope = key }
    if (pending) return pending
    if ((active.value && !force) || !school || !user) return Promise.resolve()
    if (!active.value) { entry.value++; active.value = true }
    const turn = generation
    const valid = () => active.value && turn === generation && school === context.school() && user === context.user() && scope === context.scope()
    error.value = ''
    const request = Promise.resolve().then(async () => {
      try {
        const value = await context.load(school, force, scope)
        if (!valid()) return
        const time = Date.parse(value.server_time)
        if (Number.isFinite(time)) offset.value = time - Date.now()
        snapshot.value = value
        denied.value = false
      } catch (failure) {
        if (valid()) {
          if (displayDenied(failure)) { denied.value = true; snapshot.value = undefined; offset.value = 0 }
          error.value = failure instanceof Error ? failure.message : '展示配置加载失败'
        }
      } finally { if (pending === request) pending = undefined }
    })
    pending = request
    return request
  }
  function pause() { generation++; active.value = false; pending = undefined; error.value = '' }
  function hide() { pause(); snapshot.value = undefined; offset.value = 0; displayScope = ''; denied.value = false }
  return { active, entry, offset, snapshot, error, denied, show, pause, hide, refresh: () => show(true) }
}
