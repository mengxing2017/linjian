import {
  createOperationsClient,
  createServiceOperationsClient,
} from '@linjian/api-contract/operations'
import { client } from '../../../../app/api'
import { createHotRankingAdminClient } from '@linjian/api-contract/community'
export const serviceApi = createServiceOperationsClient(client)
export const operationsApi = createOperationsClient(client)
export const hotRankingApi = createHotRankingAdminClient(client)
