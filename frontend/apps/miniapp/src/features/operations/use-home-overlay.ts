import { computed, nextTick, shallowRef } from 'vue'

type Overlay = { kind: 'none' } | { kind: 'bannerPreview' | 'groupQr' | 'groupQrPreview' | 'contact' | 'contactPreview' | 'homeEntry'; id: string }
interface QrRequest { id: string; valid: () => boolean; opened: () => void }

export function useHomeOverlay() {
  const state = shallowRef<Overlay>({ kind: 'none' })
  const pending = shallowRef<QrRequest>()
  let generation = 0
  function drain() {
    if (state.value.kind !== 'none') return
    const request = pending.value
    pending.value = undefined
    if (!request?.valid()) return
    state.value = { kind: 'groupQr', id: request.id }
    request.opened()
  }
  function close(kind: Overlay['kind'], id: string) {
    if (state.value.kind !== kind || !('id' in state.value) || state.value.id !== id) return
    state.value = { kind: 'none' }
    const turn = generation
    void nextTick(() => { if (turn === generation) drain() })
  }
  return {
    state,
    obscured: computed(() => state.value.kind !== 'none' || !!pending.value),
    openBanner(id: string) {
      if (state.value.kind !== 'none') return false
      state.value = { kind: 'bannerPreview', id }
      return true
    },
    requestQr(request: QrRequest) {
      if (!request.valid()) return
      if (state.value.kind === 'groupQr' || state.value.kind === 'groupQrPreview') return
      pending.value = request
      drain()
    },
    closeBanner: (id: string) => close('bannerPreview', id),
    openEntry(id: string) {
      if (state.value.kind !== 'none') return false
      state.value = { kind: 'homeEntry', id }
      return true
    },
    closeEntry: (id: string) => close('homeEntry', id),
    openContact() {
      if (state.value.kind !== 'none') return false
      state.value = { kind: 'contact', id: 'customer' }
      return true
    },
    closeContact() {
      close('contact', 'customer')
      close('contactPreview', 'customer')
    },
    previewContact() {
      if (state.value.kind === 'contact') state.value = { kind: 'contactPreview', id: 'customer' }
    },
    returnContact() {
      if (state.value.kind === 'contactPreview') state.value = { kind: 'contact', id: 'customer' }
    },
    closeQr: (id: string) => close('groupQr', id),
    previewQr(id: string) {
      if (state.value.kind === 'groupQr' && state.value.id === id) state.value = { kind: 'groupQrPreview', id }
    },
    returnQr(id: string) {
      if (state.value.kind === 'groupQrPreview' && state.value.id === id) state.value = { kind: 'groupQr', id }
    },
    cancelQr(id: string) {
      if (pending.value?.id === id) pending.value = undefined
      close('groupQr', id)
      close('groupQrPreview', id)
    },
    reset() { generation++; pending.value = undefined; state.value = { kind: 'none' } },
  }
}
export type HomeOverlay = ReturnType<typeof useHomeOverlay>
