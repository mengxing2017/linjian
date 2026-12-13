import { createIdentityClient } from './contract'
import { client } from '../../../../app/api'
export const registrationBlockApi = createIdentityClient(client)
export const registrationBlocksKey = ['linjian', 'registration-blocks'] as const
