import { expect, it, vi } from 'vitest'
import { createOnboarding } from '../src/pages/user/features/identity/use-onboarding'
import type { OnboardingProgress, OnboardingReady, OnboardingResult } from '../src/features/identity/api'
import { sessionCredentials } from './session-credentials'

const pending: OnboardingProgress = {
  id: 'current', state: 'school_required', ticket: 'a'.repeat(64),
  expires_at: '2026-12-03T12:30:00Z', first_login: true, school_id: null,
  documents: [], accepted: [], registration_profile: {
    default_avatar_url: '/api/v1/miniapp/default-avatar-assets/student-v1-07',
    nickname_required: true, upload_allowed: false,
  },
}
const confirmed: OnboardingProgress = { ...pending, registration_profile: { ...pending.registration_profile!, upload_allowed: true } }
const ready: OnboardingReady = { ...sessionCredentials(), state: 'ready' }
function setup() {
  let keys = 0
  const identity = {
    onboarding: vi.fn<(action: 'status' | 'confirm' | 'complete', input: unknown) => Promise<OnboardingResult>>(),
    onboardingSchools: vi.fn().mockResolvedValue([]), cancelOnboarding: vi.fn().mockResolvedValue({ state: 'cancelled' as const }),
    uploadOnboardingAvatar: vi.fn().mockResolvedValue({ id: 'uploaded-asset', url: '/image' }),
  }
  const readAvatar = vi.fn().mockResolvedValue(new ArrayBuffer(8)), releaseAvatar = vi.fn(), onReady = vi.fn()
  const form = createOnboarding({ identity, documents: { list: vi.fn().mockResolvedValue([]) },
    start: vi.fn().mockResolvedValue(pending), ready: onReady, requestKey: () => `key-${++keys}`,
    readAvatar, releaseAvatar,
  })
  async function begin() { await form.begin(); form.choose('school'); form.nickname.value = '校园小林' }
  return { form, identity, readAvatar, releaseAvatar, onReady, begin }
}
it('requires a trimmed nickname before confirming or uploading and counts Unicode scalars', async () => {
  const { form, identity, begin } = setup()
  await begin()
  form.nickname.value = '  '
  await form.submit()
  expect(form.error.value).toContain('1～100')
  expect(identity.onboarding).not.toHaveBeenCalled()
  form.nickname.value = '😀'.repeat(101)
  await form.submit()
  expect(identity.onboarding).not.toHaveBeenCalled()
  form.nickname.value = `  ${'😀'.repeat(100)}  `
  expect(form.nicknameLength.value).toBe(100)
  identity.onboarding.mockResolvedValueOnce(confirmed).mockResolvedValueOnce(ready)
  await form.submit()
  expect(identity.onboarding.mock.calls[1][1]).toMatchObject({ profile: { nickname: '😀'.repeat(100), avatar: { kind: 'default' } } })
})
it('previews a chosen image locally and uploads only after protocol confirmation', async () => {
  const { form, identity, begin, readAvatar, onReady } = setup()
  await begin()
  form.chooseAvatar('/tmp/personal.png')
  expect(form.avatarPath.value).toBe('/tmp/personal.png')
  expect(identity.uploadOnboardingAvatar).not.toHaveBeenCalled()
  expect(readAvatar).not.toHaveBeenCalled()
  identity.onboarding.mockResolvedValueOnce(confirmed).mockResolvedValueOnce(ready)
  await form.submit()
  expect(identity.onboarding.mock.invocationCallOrder[0]).toBeLessThan(identity.uploadOnboardingAvatar.mock.invocationCallOrder[0])
  expect(identity.uploadOnboardingAvatar).toHaveBeenCalledWith(pending.ticket, expect.any(ArrayBuffer), 'key-1')
  expect(identity.onboarding.mock.calls[1][1]).toMatchObject({ profile: { nickname: '校园小林', avatar: { kind: 'uploaded', asset_id: 'uploaded-asset' } } })
  expect(onReady).toHaveBeenCalledWith(ready)
})
it('preserves a failed upload and reuses its bytes and key when retrying', async () => {
  const { form, identity, begin, readAvatar } = setup()
  await begin(); form.chooseAvatar('/personal.png')
  identity.onboarding.mockResolvedValue(confirmed)
  identity.uploadOnboardingAvatar.mockRejectedValueOnce(new Error('upload response lost'))
  await form.submit()
  expect(form.nickname.value).toBe('校园小林')
  expect(form.selected.value).toBe('school')
  expect(form.avatarPath.value).toBe('/personal.png')
  expect(form.writeUncertain.value).toBe(false)
  identity.onboarding.mockResolvedValueOnce(confirmed).mockResolvedValueOnce(ready)
  await form.submit()
  expect(identity.uploadOnboardingAvatar.mock.calls[1]).toEqual(identity.uploadOnboardingAvatar.mock.calls[0])
  expect(readAvatar).toHaveBeenCalledOnce()
})
it('allows explicit fallback to the assigned default after upload failure', async () => {
  const { form, identity, begin, releaseAvatar } = setup()
  await begin(); form.chooseAvatar('/personal.png')
  identity.onboarding.mockResolvedValueOnce(confirmed)
  identity.uploadOnboardingAvatar.mockRejectedValueOnce(new Error('invalid image'))
  await form.submit()
  form.useDefaultAvatar()
  expect(releaseAvatar).toHaveBeenCalledWith('/personal.png')
  identity.onboarding.mockResolvedValueOnce(confirmed).mockResolvedValueOnce(ready)
  await form.submit()
  expect(identity.onboarding.mock.lastCall?.[1]).toMatchObject({ profile: { avatar: { kind: 'default' } } })
  expect(identity.uploadOnboardingAvatar).toHaveBeenCalledOnce()
})
it('freezes an uncertain completion and retries the exact payload after checking status', async () => {
  const { form, identity, begin } = setup()
  await begin()
  identity.onboarding.mockResolvedValueOnce(confirmed).mockRejectedValueOnce(new Error('completion response lost'))
  await form.submit()
  const original = identity.onboarding.mock.calls[1][1]
  expect(form.writeUncertain.value).toBe(true)
  expect(form.locked.value).toBe(true)
  form.choose('wrong-school'); form.chooseAvatar('/wrong.png'); form.useDefaultAvatar()
  expect(form.selected.value).toBe('school')
  expect(form.avatarPath.value).toBe('')
  // Even a programmatic draft mutation cannot alter the frozen write payload.
  form.nickname.value = 'different'
  identity.onboarding.mockResolvedValueOnce(confirmed).mockResolvedValueOnce(ready)
  await form.submit()
  expect(identity.onboarding.mock.calls.map(([action]) => action)).toEqual(['confirm', 'complete', 'status', 'complete'])
  expect(identity.onboarding.mock.calls[3][1]).toEqual(original)
  expect(form.writeUncertain.value).toBe(false)
})
it('recovers success from status without resending the write', async () => {
  const { form, identity, begin, onReady } = setup()
  await begin()
  identity.onboarding.mockResolvedValueOnce(confirmed).mockRejectedValueOnce(new Error('lost'))
  await form.submit()
  identity.onboarding.mockResolvedValueOnce(ready)
  await form.show()
  expect(identity.onboarding.mock.calls.map(([action]) => action)).toEqual(['confirm', 'complete', 'status'])
  expect(onReady).toHaveBeenCalledWith(ready)
})
it('ignores an upload response after leaving and clears draft on identity disposal', async () => {
  const { form, identity, begin, releaseAvatar } = setup()
  await begin(); form.chooseAvatar('/personal.png')
  identity.onboarding.mockResolvedValueOnce(confirmed)
  let finish!: (value: { id: string; url: string }) => void
  identity.uploadOnboardingAvatar.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const operation = form.submit()
  await vi.waitFor(() => expect(identity.uploadOnboardingAvatar).toHaveBeenCalledOnce())
  form.hide(); finish({ id: 'late-asset', url: '/late' }); await operation
  expect(identity.onboarding).toHaveBeenCalledOnce()
  form.dispose()
  expect(form.nickname.value).toBe('')
  expect(form.avatarPath.value).toBe('')
  expect(form.progress.value).toBeUndefined()
  expect(releaseAvatar).toHaveBeenCalledWith('/personal.png')
})
it('rejects unsupported upload capability without losing the selected photo', async () => {
  const { form, identity, begin } = setup()
  await begin(); form.chooseAvatar('/personal.png')
  identity.onboarding.mockResolvedValueOnce(pending)
  await form.submit()
  expect(identity.uploadOnboardingAvatar).not.toHaveBeenCalled()
  expect(form.avatarPath.value).toBe('/personal.png')
  expect(form.error.value).toContain('确认当前协议')
})
