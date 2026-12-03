import { ref, shallowRef } from 'vue'
import type { Display } from './api'

interface Context {
  school: () => string
  user: () => string | undefined
  scope: () => string
  load: (school: string, force: boolean, scope: string) => Promise<Display>
}
export function useHomeDisplay(context: Context) {
  const active = ref(false), entry = ref(0), offset = ref(0), error = ref('')
  const snapshot = shallowRef<Display>()
  let generation = 0, pending: Promise<void> | undefined
  function show(force = false): Promise<void> {
    if (pending) return pending
    if ((active.value && !force) || !context.school() || !context.user()) return Promise.resolve()
    if (!active.value) { entry.value++; active.value = true }
    const school = context.school(), user = context.user(), scope = context.scope(), turn = generation
    const valid = () => active.value && turn === generation && school === context.school() && user === context.user() && scope === context.scope()
    error.value = ''
    const request = Promise.resolve().then(async () => {
      try {
        const value = await context.load(school, force, scope)
        if (!valid()) return
        const time = Date.parse(value.server_time)
        if (Number.isFinite(time)) offset.value = time - Date.now()
        snapshot.value = value
      } catch (failure) {
        if (valid()) error.value = failure instanceof Error ? failure.message : '展示配置加载失败'
      } finally { if (pending === request) pending = undefined }
    })
    pending = request
    return request
  }
  function hide() { generation++; active.value = false; pending = undefined; snapshot.value = undefined; error.value = ''; offset.value = 0 }
  return { active, entry, offset, snapshot, error, show, hide, refresh: () => show(true) }
}
