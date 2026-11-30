import { createClient } from '../../features/identity/api/contract'
import { createIdentityClient } from '../../features/identity/api/contract'
import { createUniTransport } from '../transport'
import { createSessionCoordinator } from '../session-renewal'
import { createLegalDocumentsClient } from '../../features/legal-documents/api/contract'
const base = import.meta.env.VITE_LINJIAN_API_BASE_URL ?? ''
const transport = createUniTransport(base)
const coordinator = createSessionCoordinator({
  refresh: (token, key) => createIdentityClient(client).refreshMiniapp(token, key),
  reauthenticate: async (token, key) => {
    const result = await uni.login({ provider: 'weixin' })
    if (!result.code) throw new Error('微信登录未返回有效凭证，请重试')
    return createIdentityClient(client).reauthenticateMiniapp(token, key, result.code)
  },
})
export const client = createClient(coordinator.transport(transport))
export const legalDocuments = createLegalDocumentsClient(client)
