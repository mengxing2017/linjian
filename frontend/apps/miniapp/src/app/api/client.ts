import { createClient } from '../../features/identity/api/contract'
import { createIdentityClient } from '../../features/identity/api/contract'
import { createUniTransport } from '../transport'
import { createSessionCoordinator } from '../session-renewal'
import { wechatLoginCode } from '../wechat-login'
import { createLegalDocumentsClient } from '../../features/legal-documents/api/contract'
import { createDirectMessagesClient } from '../../features/direct-messages/api/contract'
const base = import.meta.env.VITE_LINJIAN_API_BASE_URL ?? ''
const transport = createUniTransport(base)
const coordinator = createSessionCoordinator({
  refresh: (token, key, signal) => createIdentityClient(client).refreshMiniapp(token, key, signal),
  reauthenticate: async (token, key, signal) => {
    const code = await wechatLoginCode(signal)
    return createIdentityClient(client).reauthenticateMiniapp(token, key, code, signal)
  },
})
export const client = createClient(coordinator.transport(transport))
export const legalDocuments = createLegalDocumentsClient(client)
export const directMessagesApi = createDirectMessagesClient(client)
