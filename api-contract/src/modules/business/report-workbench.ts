import type { Cancellation, Client } from '../../http/client'
import { part, scope } from './paths'
import type { CaseState, CommentReportReason } from './types'

export type ReportAction = 'take_post_offline' | 'hide_comment' | 'delete_target' | 'uphold_no_action' | 'dismiss'
export type ReportReason = CommentReportReason | 'no_violation' | 'insufficient_evidence'
export type ReportTarget = 'post' | 'comment'
export type ReportTargetStatus = 'visible' | 'hidden' | 'offline' | 'deleted'
export type ReportDispositionInput = {
  action: ReportAction; reason_code: ReportReason; note?: string
  case_revision: number; target_revision?: number; request_id: string
}
export type ReportDisposition = {
  id: string; case_id: string; state: Exclude<CaseState, 'open'>; case_revision: number
  action?: ReportAction; reason_code: ReportReason; note?: string; handled_at: string; actor_id: string
  effect?: { before: ReportTargetStatus; after: ReportTargetStatus; previous_revision: number; revision: number } | null
}
export type ReportQueueItem = {
  id: string; created_at: string; state: CaseState; content: string; reason_category: CommentReportReason | null
  target_type: ReportTarget; target_label: string | null; target_status: ReportTargetStatus | null
  handled_at: string | null; handled_by_name: string | null
}
export type ReportWorkbenchCase = Omit<ReportQueueItem, 'target_label' | 'target_status'> & {
  school_id: string; post_id: string | null; comment_id: string | null; reporter_name: string | null
  revision: number; images: string[]; resolution: string; related_open_count: number
  allowed_actions: ReportAction[]; disposition: ReportDisposition | null
  target: { revision: number; status: ReportTargetStatus; title?: string | null; content: string | null; parent_title?: string | null } | null
  comment_evidence: { content: string; revision: number; captured_at: string } | null
  latest_content_action?: { status: ReportTargetStatus | null; handled_at: string; handled_by_name: string | null } | null
}
export type ReportQueue = { id: string; items: ReportQueueItem[]; open_count: number; closed_count: number }
export type ReportQueueFilter = {
  page?: number; size?: number; state?: 'open' | 'closed'; target_type?: ReportTarget; search?: string
  created_from?: string; created_to?: string; sort?: 'oldest' | 'newest'; comment_id?: string; post_id?: string
}

export function createReportWorkbenchClient(client: Pick<Client, 'requestResource'>) {
  return {
    queue(school: string, filter: ReportQueueFilter, signal?: Cancellation) {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(filter)) {
        if (value !== undefined && value !== '') query.set(key === 'page' ? 'page[number]' : key === 'size' ? 'page[size]' : key, String(value))
      }
      return client.requestResource<ReportQueue>(scope(school, 'report-queue') + `?${query}`, 'GET', undefined, signal)
    },
    detail: (school: string, id: string, signal?: Cancellation) =>
      client.requestResource<ReportWorkbenchCase>(scope(school, `report-queue/${part(id)}`), 'GET', undefined, signal),
    dispose: (school: string, id: string, input: ReportDispositionInput) =>
      client.requestResource<ReportDisposition>(scope(school, `cases/${part(id)}/dispositions`), 'POST', input),
  }
}
