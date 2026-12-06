import { inject, onUnmounted, provide, readonly, ref, type InjectionKey, type Ref } from 'vue'

export const contentClockKey: InjectionKey<Readonly<Ref<number>>> = Symbol('linjian-content-clock')

export function provideContentClock() {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  function start() {
    now.value = Date.now()
    if (timer !== undefined) return
    timer = setInterval(() => { now.value = Date.now() }, 30000)
  }
  function stop() {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }
  provide(contentClockKey, readonly(now))
  onUnmounted(stop)
  return { now: readonly(now), start, stop }
}

export function useContentClock() {
  return inject(contentClockKey, undefined) ?? readonly(ref(Date.now()))
}
