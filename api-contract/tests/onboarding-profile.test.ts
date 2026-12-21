import { expect, it, vi } from 'vitest'
import { createClient, type Transport } from '../src/http/client'
import { createIdentityClient } from '../src/modules/identity'
import { createMiniappUsersClient } from '../src/modules/miniapp-users'
import upload from '../fixtures/onboarding-avatar-upload.json'
import profile from '../fixtures/onboarding-profile-input.json'
import ready from '../fixtures/onboarding-ready.json'
import progress from '../fixtures/onboarding-progress.json'
const response = (body: unknown) => ({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
it('reads the optional server nickname suggestion from the registration progress resource', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue(response(progress))
  const api = createIdentityClient(createClient(transport))
  const result = await api.startOnboarding('wechat-code')
  expect(result).toMatchObject({ registration_profile: { suggested_nickname: '用户314159265' } })
})
it('submits a final registration profile through the existing JSON:API onboarding command', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue(response(ready))
  const api = createIdentityClient(createClient(transport))
  await api.onboarding('complete', profile.data.attributes as Parameters<typeof api.onboarding>[1])
  expect(JSON.parse(String(transport.mock.calls[0][0].body))).toEqual(profile)
})
it('uploads binary bytes using a scoped ticket and stable idempotency key outside the URL', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue(response(upload))
  const api = createIdentityClient(createClient(transport)), bytes = new ArrayBuffer(8)
  expect(await api.uploadOnboardingAvatar('private-ticket', bytes, 'stable-key')).toEqual({ id: upload.data.id, ...upload.data.attributes })
  expect(transport.mock.calls[0][0]).toMatchObject({
    path: '/api/v1/auth/miniapp/onboarding/avatar-assets', method: 'POST', body: bytes,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Linjian-Onboarding-Ticket': 'private-ticket', 'Idempotency-Key': 'stable-key' },
  })
})
it('reads bounded public defaults while retaining a strict avatar URL allowlist', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue({ status: 200, headers: {}, body: new ArrayBuffer(8) })
  const api = createMiniappUsersClient(createClient(transport))
  await api.avatar('/api/v1/miniapp/default-avatar-assets/student-v1-01')
  await api.avatar('/api/v1/miniapp/default-avatar-assets/student-v1-30')
  for (const path of [
    '/api/v1/miniapp/default-avatar-assets/student-v1-00',
    '/api/v1/miniapp/default-avatar-assets/student-v1-31',
    '/api/v1/miniapp/default-avatar-assets/student-v1-01/../secret',
    '/api/v1/miniapp/default-avatar-assets/student-v1-01?ticket=secret',
    'https://external.test/avatar.png',
  ]) expect(() => api.avatar(path)).toThrow('头像地址无效')
  expect(transport).toHaveBeenCalledTimes(2)
})
