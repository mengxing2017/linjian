import { createIdentityClient } from './contract'
import { client } from '../../../app/api/client'
const api = createIdentityClient(client)
export const identityApi = {
  cancellationChallenge: api.cancellationChallenge,
  cancelAccount: api.cancelAccount,
  cancellationStatus: api.cancellationStatus,
  startOnboarding: api.startOnboarding,
  uploadOnboardingAvatar: api.uploadOnboardingAvatar,
  onboarding: api.onboarding,
  cancelOnboarding: api.cancelOnboarding,
  onboardingSchools: api.onboardingSchools,
  session: api.session,
  refreshMiniapp: api.refreshMiniapp,
  reauthenticateMiniapp: api.reauthenticateMiniapp,
  logoutMiniapp: api.logoutMiniapp,
}
