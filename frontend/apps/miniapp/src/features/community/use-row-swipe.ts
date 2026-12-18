import { ref } from 'vue'

export type RowTouch = { touches?: ArrayLike<{ clientX: number; clientY: number }> }

export function useRowSwipe() {
  const expanded = ref('')
  let gesture: { id: string; x: number; y: number; direction?: 'horizontal' | 'vertical'; delta: number } | undefined
  let suppressed: { id: string; until: number } | undefined

  function reset() {
    if (gesture) suppressed = { id: gesture.id, until: Date.now() + 500 }
    gesture = undefined
    expanded.value = ''
  }
  function start(id: string, event: RowTouch) {
    if (event.touches?.length !== 1) { reset(); return }
    const touch = event.touches[0]
    suppressed = undefined
    gesture = { id, x: touch.clientX, y: touch.clientY, delta: 0 }
  }
  function move(id: string, event: RowTouch) {
    if (gesture?.id !== id) return
    if (event.touches?.length !== 1) { reset(); return }
    const touch = event.touches[0]
    const horizontal = touch.clientX - gesture.x, vertical = touch.clientY - gesture.y
    if (!gesture.direction && Math.max(Math.abs(horizontal), Math.abs(vertical)) >= 10) {
      gesture.direction = Math.abs(horizontal) > Math.abs(vertical) * 1.25 ? 'horizontal' : 'vertical'
      if (gesture.direction === 'vertical') expanded.value = ''
    }
    gesture.delta = horizontal
  }
  function end(id: string) {
    if (gesture?.id !== id) return
    if (gesture.direction) suppressed = { id, until: Date.now() + 500 }
    if (gesture.direction === 'horizontal') {
      if (gesture.delta <= -36) expanded.value = id
      if (gesture.delta >= 36) expanded.value = ''
    }
    gesture = undefined
  }
  function canTap(id: string) {
    if (gesture || (suppressed?.id === id && suppressed.until > Date.now())) return false
    if (!expanded.value) return true
    reset()
    return false
  }
  return { expanded, start, move, end, reset, canTap }
}
