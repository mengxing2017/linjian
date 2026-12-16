import { createVerificationsClient } from '@linjian/api-contract/verifications'
import { client } from '../../../../../app/api'

export const verifications = createVerificationsClient(client)
export type { Application, Business, Kind, Material, Purpose, Qualification } from '@linjian/api-contract/verifications'
