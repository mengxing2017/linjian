import { createVerificationsClient } from '@linjian/api-contract/verifications'
import { client } from '../../../../app/api'

export const verifications = createVerificationsClient(client)
export type { Application, Kind } from '@linjian/api-contract/verifications'
