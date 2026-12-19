import { createReportWorkbenchClient } from '@linjian/api-contract/business'
import { client } from '../../../../app/api'

export const reportWorkbench = createReportWorkbenchClient(client)
