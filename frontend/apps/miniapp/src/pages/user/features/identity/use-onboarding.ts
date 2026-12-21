import { computed, ref } from 'vue'
import { identityApi, type RegistrationProfile, type OnboardingInput, type LegalAcceptance, type OnboardingProgress, type OnboardingReady, type OnboardingResult, type OnboardingSchool } from '../../../../features/identity/api'
import { legalDocuments, type LegalSummary } from '../../../../features/legal-documents/api'
import type { SchoolRecommendation } from '../../../../features/school-context/api'

export function createOnboarding(dependencies: {
  identity: Pick<typeof identityApi, 'onboarding' | 'onboardingSchools' | 'cancelOnboarding'> & Partial<Pick<typeof identityApi, 'uploadOnboardingAvatar'>>
  documents: Pick<typeof legalDocuments, 'list'>
  start: () => Promise<OnboardingResult>
  ready: (value: OnboardingReady) => Promise<void>
  requestKey: () => string
  readAvatar?: (path: string) => Promise<ArrayBuffer>
  releaseAvatar?: (path: string) => void
}) {
  const documents = ref<LegalSummary[]>([]), schools = ref<OnboardingSchool[]>([])
  const selected = ref(''), bound = ref(''), query = ref(''), page = ref(1), more = ref(false)
  const checked = ref<Record<string, number>>({})
  const progress = ref<OnboardingProgress>()
  const busy = ref(false), error = ref(''), loaded = ref(false)
  const nickname = ref(''), avatarPath = ref(''), writeUncertain = ref(false)
  const suggestedNickname = ref(''), searchBusy = ref(false), searchError = ref(''), searched = ref(false)
  const nicknameLength = computed(() => Array.from(nickname.value.trim()).length)
  const locked = computed(() => busy.value || writeUncertain.value)
  let pendingCompletion: OnboardingInput | undefined
  let uploadKey = '', uploadTicket = '', uploadedId = ''
  let avatarBytes: ArrayBuffer | undefined
  let generation = 0, key = '', fingerprint = ''
  let searchGeneration = 0
  let recommendations: { ticket: string; items: SchoolRecommendation[] } | undefined
  function clearAvatar() {
    if (avatarPath.value) dependencies.releaseAvatar?.(avatarPath.value)
    avatarPath.value = ''; uploadKey = ''; uploadTicket = ''; uploadedId = ''; avatarBytes = undefined
  }
  function chooseAvatar(path: string) {
    if (locked.value || !path || avatarPath.value === path) return
    clearAvatar(); avatarPath.value = path
  }
  function useDefaultAvatar() { if (!locked.value) clearAvatar() }
  function resetDraft() {
    recommendations = undefined
    clearAvatar(); nickname.value = ''; pendingCompletion = undefined; writeUncertain.value = false
    key = ''; fingerprint = ''; suggestedNickname.value = ''; loaded.value = false
    setQuery(''); selected.value = ''; bound.value = ''; documents.value = []
  }
  function reconcile(rows: LegalSummary[], accepted: LegalAcceptance[] = []) {
    const next: Record<string, number> = {}
    for (const row of rows) {
      if (checked.value[row.kind] === row.revision || accepted.some(value => value.kind === row.kind && value.revision === row.revision)) next[row.kind] = row.revision
    }
    checked.value = next
    documents.value = rows
  }
  function apply(value: OnboardingProgress) {
    if (progress.value && progress.value.ticket !== value.ticket) { resetDraft(); checked.value = {} }
    progress.value = value
    bound.value = value.school_id ?? ''
    if (bound.value) selected.value = bound.value
    if (value.first_login) suggestedNickname.value = value.registration_profile?.suggested_nickname ?? suggestedNickname.value
    else suggestedNickname.value = ''
    reconcile(value.documents, value.accepted)
    loaded.value = true
  }
  const requiresDocuments = computed(() => progress.value?.first_login !== false || (!!bound.value && progress.value.state === 'consent_required'))
  const missing = computed(() => requiresDocuments.value ? documents.value.filter(row => checked.value[row.kind] !== row.revision) : [])
  const checkedAll = computed(() => documents.value.length > 0 && !missing.value.length)
  const needsConsent = computed(() => requiresDocuments.value && documents.value.length > 0)
  const needsOnboarding = computed(() => !!progress.value && (!bound.value || progress.value.state === 'consent_required'))
  function useSuggestedNickname() {
    if (!locked.value && !nickname.value.trim()) nickname.value = suggestedNickname.value
  }
  function stopSearch() { searchGeneration++; searchBusy.value = false }
  function setQuery(value: string) {
    stopSearch(); query.value = value; schools.value = []; page.value = 1; more.value = false
    searched.value = false; searchError.value = ''
  }
  async function find(reset = true) {
    if (locked.value || (searchBusy.value && !reset) || (!reset && !more.value)) return
    const turn = ++searchGeneration, next = reset ? 1 : page.value + 1
    searchBusy.value = true; searchError.value = ''
    try {
      const rows = await dependencies.identity.onboardingSchools(query.value.trim(), next)
      if (turn !== searchGeneration) return
      schools.value = reset ? rows : [...schools.value, ...rows]
      page.value = next; more.value = rows.length === 20; searched.value = true
    } catch (failure) {
      if (turn === searchGeneration) searchError.value = failure instanceof Error ? failure.message : '学校目录未能加载，请重试'
    } finally { if (turn === searchGeneration) searchBusy.value = false }
  }
  async function run(action: (current: () => boolean) => Promise<void>) {
    if (busy.value) return
    const turn = ++generation
    busy.value = true; error.value = ''
    try { await action(() => turn === generation) }
    catch (failure) {
      if (turn !== generation) return
      error.value = failure instanceof Error ? failure.message : '请求失败，请重试'
      if (failure instanceof Error && 'code' in failure && failure.code === 'miniapp_user_banned' && 'meta' in failure) {
        const expiry = (failure.meta as { ban_expires_at?: unknown } | undefined)?.ban_expires_at
        if (typeof expiry === 'string' && Number.isFinite(Date.parse(expiry))) {
          const beijing = new Date(Date.parse(expiry) + 8 * 60 * 60 * 1000).toISOString()
          error.value += `。封禁到期时间：${beijing.slice(0, 19).replace('T', ' ')}（北京时间）`
        }
      }
      if (failure && typeof failure === 'object') {
        if ('status' in failure && failure.status === 401) { progress.value = undefined; checked.value = {}; resetDraft() }
        else if ('code' in failure && failure.code === 'school_unavailable' && !bound.value) {
          selected.value = ''; setQuery(''); error.value = '该学校暂不可入驻，请重新选择学校'
        }
      }
    } finally { if (turn === generation) busy.value = false }
  }
  async function receive(value: OnboardingResult, current: () => boolean) {
    if (!current()) return false
    if (value.state === 'ready') { pendingCompletion = undefined; writeUncertain.value = false; await dependencies.ready(value); return false }
    apply(value)
    if (!value.first_login && value.school_id && value.state === 'school_required') {
      const result = await complete(value.ticket, value.school_id, undefined, current)
      if (!current()) return false
      if (result.state !== 'ready') throw new Error('登录尚未完成，请重试')
      await dependencies.ready(result)
      return false
    }
    return true
  }
  async function sendCompletion(input: OnboardingInput, current: () => boolean) {
    pendingCompletion = input
    writeUncertain.value = true
    try {
      const result = await dependencies.identity.onboarding('complete', input)
      if (current()) { pendingCompletion = undefined; writeUncertain.value = false }
      return result
    } catch (failure) {
      const status = failure && typeof failure === 'object' && 'status' in failure ? Number(failure.status) : 0
      // A transport/server failure may have happened after the transaction committed.
      if (current() && status >= 400 && status < 500) { pendingCompletion = undefined; writeUncertain.value = false }
      throw failure
    }
  }
  function complete(ticket: string, school: string, profile: RegistrationProfile | undefined, current: () => boolean) {
    const nextFingerprint = JSON.stringify([ticket, school, profile])
    if (!key || fingerprint !== nextFingerprint) { key = dependencies.requestKey(); fingerprint = nextFingerprint }
    return sendCompletion({ ticket, school_id: school, request_key: key, ...(profile ? { profile } : {}) }, current)
  }
  async function registrationProfile(ticket: string, current: () => boolean): Promise<RegistrationProfile | undefined> {
    if (!progress.value?.first_login) return undefined
    const name = nickname.value.trim()
    if (!name || Array.from(name).length > 100) throw new Error('请填写 1～100 个字符的昵称')
    if (!avatarPath.value) return { nickname: name, avatar: { kind: 'default' } }
    if (!dependencies.readAvatar || !dependencies.identity.uploadOnboardingAvatar) throw new Error('头像上传暂不可用，请重试或使用系统头像')
    if (!progress.value.registration_profile?.upload_allowed) throw new Error('请先确认当前协议后再上传头像')
    if (uploadTicket !== ticket) { uploadKey = ''; uploadedId = ''; uploadTicket = ticket }
    if (!uploadedId) {
      const path = avatarPath.value
      const bytes = avatarBytes ?? await dependencies.readAvatar(path)
      if (!current()) throw new Error('上传已取消')
      avatarBytes = bytes
      if (!uploadKey) uploadKey = dependencies.requestKey()
      const result = await dependencies.identity.uploadOnboardingAvatar(ticket, bytes, uploadKey)
      if (!current()) throw new Error('上传已取消')
      uploadedId = result.id
    }
    return { nickname: name, avatar: { kind: 'uploaded', asset_id: uploadedId } }
  }
  function show() {
    return run(async current => {
      loaded.value = false
      const needsStatus = !!progress.value
      if (progress.value) {
        const result = await dependencies.identity.onboarding('status', { ticket: progress.value.ticket })
        if (!(await receive(result, current))) return
      }
      loaded.value = false
      const rows = await dependencies.documents.list()
      if (!current()) return
      if (needsStatus && !rows.length && documents.value.length) throw new Error('协议配置已变化，请重试加载')
      reconcile(rows); loaded.value = true
    })
  }
  async function begin() {
    return run(async current => {
      if (progress.value && !bound.value) return
      const result = progress.value
        ? await dependencies.identity.onboarding('status', { ticket: progress.value.ticket })
        : await dependencies.start()
      await receive(result, current)
    })
  }
  function submit() {
    return run(async current => {
      if (pendingCompletion) {
        const original = pendingCompletion
        const status = await dependencies.identity.onboarding('status', { ticket: original.ticket })
        if (!(await receive(status, current))) return
        await receive(await sendCompletion(original, current), current)
        return
      }
      if (!loaded.value) throw new Error('请先重试加载协议')
      if (!progress.value) {
        const result = await dependencies.start()
        if (!(await receive(result, current))) return
      }
      if (missing.value.length) throw new Error('请阅读并勾选全部已配置的协议与政策')
      if (!selected.value) throw new Error('请选择你的学校')
      if (progress.value!.first_login && (!nicknameLength.value || nicknameLength.value > 100)) throw new Error('请填写 1～100 个字符的昵称')
      const ticket = progress.value!.ticket
      const confirmation = await dependencies.identity.onboarding('confirm', { ticket, acceptances: documents.value.filter(row => checked.value[row.kind] === row.revision).map(row => ({ kind: row.kind, revision: row.revision })) })
      if (!(await receive(confirmation, current))) return
      if (progress.value?.state === 'consent_required') throw new Error('协议已更新，请重新阅读并确认')
      const profile = await registrationProfile(ticket, current)
      if (!current()) return
      const result = await complete(ticket, selected.value, profile, current)
      if (await receive(result, current)) throw new Error('协议已更新，请重新阅读并确认')
    })
  }
  function choose(id: string) {
    if (locked.value || bound.value) return
    selected.value = id
    if (loaded.value) error.value = ''
  }
  function stageRecommendations(ticket: string, items: SchoolRecommendation[]) {
    if (progress.value?.ticket === ticket && progress.value.first_login && !bound.value && !selected.value)
      recommendations = { ticket, items }
  }
  function takeRecommendations() {
    const staged = recommendations
    recommendations = undefined
    return staged && staged.ticket === progress.value?.ticket && !bound.value && !selected.value ? staged.items : []
  }
  async function recommendationTicket() {
    const turn = generation
    if (!progress.value) {
      const result = await dependencies.start()
      if (turn !== generation) throw new Error('推荐已取消')
      if (result.state === 'ready') throw new Error('账号已有绑定学校，请继续原登录流程')
      apply(result)
    }
    if (!progress.value?.ticket || bound.value) throw new Error('请先继续微信登录，再选择学校')
    return progress.value.ticket
  }
  function toggle(values: string[]) {
    if (locked.value) return
    checked.value = Object.fromEntries(documents.value.filter(row => values.includes(row.kind)).map(row => [row.kind, row.revision]))
  }
  function acceptDocuments(accepted: boolean) { toggle(accepted ? documents.value.map(row => row.kind) : []) }
  async function cancel() {
    const ticket = progress.value?.ticket
    generation++; busy.value = false; progress.value = undefined; checked.value = {}; selected.value = ''; bound.value = ''; resetDraft(); error.value = '尚未登录，可重新选择学校并阅读协议后继续。'
    const turn = generation
    if (ticket) { try { await dependencies.identity.cancelOnboarding(ticket) } catch { if (turn === generation) error.value = '本次登录已在本机取消，请重新开始；服务端取消未确认。' } }
  }
  function dispose() { generation++; progress.value = undefined; checked.value = {}; selected.value = ''; bound.value = ''; busy.value = false; resetDraft() }
  function hide() { generation++; busy.value = false; stopSearch() }
  return { nickname, nicknameLength, suggestedNickname, useSuggestedNickname, avatarPath, writeUncertain, locked, chooseAvatar, useDefaultAvatar, hide, documents, schools, selected, bound, query, more, checked, progress, busy, error, loaded, missing, checkedAll, needsConsent, needsOnboarding, begin, show, submit, find, stopSearch, setQuery, searchBusy, searchError, searched, choose, toggle, acceptDocuments, cancel, dispose, recommendationTicket, stageRecommendations, takeRecommendations }
}
