import { onUnmounted, ref } from 'vue'
import { onScopeChange, invalidateSchool } from '../features/school-context/context'
import { openPage } from '../app/navigation'
export function handlePageError(error: unknown) {
  if (error && typeof error === 'object') {
    if ('code' in error && error.code === 'school_unavailable') invalidateSchool()
    else if ('code' in error && error.code === 'miniapp_user_banned') invalidateSchool()
  }
  return error instanceof Error ? error.message : '操作失败，请重试'
}
export function usePage(clear: () => void = () => {}) {
  const busy = ref(false),
    error = ref('')
  let generation = 0
  let interrupt: (() => void) | undefined
  function cancel() { generation++; busy.value = false; interrupt?.(); interrupt = undefined }
  const stop = onScopeChange(() => {
    cancel()
    error.value = ''
    clear()
  })
  onUnmounted(() => {
    cancel()
    stop()
  })
  async function run(action: (current: () => boolean) => Promise<void>, timeoutMs = 0) {
    if (busy.value) return
    const turn = ++generation
    const current = () => turn === generation
    busy.value = true
    error.value = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const interruption = new Promise<never>((_, reject) => {
        interrupt = () => reject(new Error('请求已取消'))
        if (timeoutMs > 0) timer = setTimeout(() => reject(new Error('页面加载超时，请重试')), timeoutMs)
      })
      await Promise.race([interruption, current() ? action(current) : Promise.resolve()])
    } catch (e) {
      if (current()) {
        generation++
        busy.value = false
        error.value = handlePageError(e)
      }
    } finally {
      if (timer) clearTimeout(timer)
      if (turn === generation) { busy.value = false; interrupt = undefined }
    }
  }
  return { busy, error, run, cancel }
}
export function confirm(content: string) {
  return new Promise<boolean>((resolve) =>
    uni.showModal({
      title: '请确认',
      content,
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    }),
  )
}
export function navigate(url: string) {
  void openPage(url).catch(() => uni.showToast({ title: '页面未能打开，请重试', icon: 'none' }))
}
