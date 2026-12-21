import { beforeEach, expect, it, vi } from 'vitest'
import { session } from '../src/features/identity/session'
import { requireSchool, schoolContext } from '../src/features/school-context/context'
import { openUserHome } from '../src/features/community/user-home-navigation'
import { useCancelledHomeScope } from '../src/pages/user/features/community/use-cancelled-home-scope'
import { navigate } from '../src/shared/use-page'

vi.mock('../src/features/identity/session', async () => {
  const { reactive } = await import('vue')
  return { session: reactive({ user: { id: 'viewer', bound_school_id: '' } }) }
})
vi.mock('../src/features/school-context/context', async () => {
  const { reactive } = await import('vue')
  const schoolContext = reactive({ id: '', generation: 0 })
  return { schoolContext, scopeKey: () => `${schoolContext.id}:${schoolContext.generation}`, requireSchool: vi.fn() }
})
vi.mock('../src/shared/use-page', () => ({ navigate: vi.fn() }))

const school = '11111111-1111-4111-8111-111111111111'
const otherSchool = '22222222-2222-4222-8222-222222222222'

beforeEach(() => {
  vi.resetAllMocks()
  schoolContext.id = school
  session.user!.bound_school_id = school
  vi.mocked(requireSchool).mockResolvedValue(true)
})

it('routes only an explicitly redacted author to a school-scoped URL without a user ID', () => {
  openUserHome(null)
  openUserHome(undefined, 'cancelled')
  openUserHome(otherSchool, 'cancelled')
  expect(navigate).not.toHaveBeenCalled()
  openUserHome(null, 'cancelled')
  expect(navigate).toHaveBeenLastCalledWith(`/pages/user/home?school=${school}&mode=cancelled`)
  openUserHome(otherSchool)
  expect(navigate).toHaveBeenLastCalledWith(`/pages/user/home?school=${school}&user=${otherSchool}`)
})

it('rejects a foreign school without loading it and hides the placeholder after the school scope changes', async () => {
  const foreign = useCancelledHomeScope(() => otherSchool)
  await foreign.show()
  expect(foreign.available.value).toBe(false)
  expect(requireSchool).not.toHaveBeenCalled()
  const home = useCancelledHomeScope(() => school)
  await home.show()
  expect(home.available.value).toBe(true)
  session.user!.bound_school_id = otherSchool
  expect(home.available.value).toBe(false)
})

it('does not commit a school check that completes after the page has been hidden', async () => {
  let resolveSchool!: (allowed: boolean) => void
  vi.mocked(requireSchool).mockReturnValueOnce(new Promise(resolve => { resolveSchool = resolve }))
  const home = useCancelledHomeScope(() => school)
  const pending = home.show()
  home.reset()
  resolveSchool(true)
  await pending
  expect(home.available.value).toBe(false)
  expect(home.loading.value).toBe(false)
})
