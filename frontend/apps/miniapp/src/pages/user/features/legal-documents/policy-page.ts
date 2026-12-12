import { ref } from 'vue'
import type { LegalDocument, LegalDocumentKind } from '../../../../features/legal-documents/api'

export interface PolicyAccess {
  expiresAt: number
  current: () => boolean
}

/** Registered users and an active onboarding flow share the policy reader. */
export function createPolicyPage(dependencies: {
  authorize: () => Promise<PolicyAccess | undefined>
  read: (kind: LegalDocumentKind) => Promise<LegalDocument>
  login: () => Promise<unknown>
}) {
  const document = ref<LegalDocument>()
  const error = ref('')
  const busy = ref(false)
  let kind: LegalDocumentKind | undefined
  let generation = 0, visible = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function invalidate() {
    generation++
    document.value = undefined
    busy.value = false
    if (timer) clearTimeout(timer)
    timer = undefined
  }
  async function load() {
    invalidate()
    if (!visible) return
    if (!kind) { error.value = '该内容暂未提供'; return }
    const turn = generation
    const current = () => visible && turn === generation
    error.value = ''; busy.value = true
    try {
      const access = await dependencies.authorize()
      if (!current()) return
      if (!access || !access.current() || !(access.expiresAt > Date.now())) {
        await dependencies.login()
        return
      }
      timer = setTimeout(() => { void load() }, Math.min(access.expiresAt - Date.now(), 2_147_483_647))
      const value = await dependencies.read(kind)
      if (current() && access.current() && access.expiresAt > Date.now()) document.value = value
    } catch (failure) {
      if (current()) error.value = failure instanceof Error ? failure.message : '协议读取失败，请重试'
    } finally {
      if (current()) busy.value = false
    }
  }
  return {
    document, error, busy,
    setKind(value: unknown) {
      kind = value === 'user_agreement' || value === 'privacy_policy' ? value : undefined
    },
    show() { visible = true; return load() },
    refresh() { return load() },
    hide() { visible = false; invalidate() },
    dispose() { visible = false; invalidate() },
  }
}
