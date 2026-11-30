import { createIdentityClient } from './contract'
import { client } from '../../../app/api/client'
const api = createIdentityClient(client)
export const identityApi = {
  startOnboarding: api.startOnboarding,
  onboarding: api.onboarding,
  cancelOnboarding: api.cancelOnboarding,
  onboardingSchools: api.onboardingSchools,
  session: api.session,
  refreshMiniapp: api.refreshMiniapp,
  reauthenticateMiniapp: api.reauthenticateMiniapp,
  logoutMiniapp: api.logoutMiniapp,
}
