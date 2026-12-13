import { Alert, Button } from 'antd'
import { PaginationControls } from '../../../shared/pagination-controls'

export function GovernanceReadError({ error, retry }: { error: Error | null; retry: () => void }) {
  return error && <Alert type="error" title={error.message} action={<Button size="small" onClick={retry}>重试读取</Button>} />
}

export function GovernancePageControls({ page, change, count, busy, error, subject }: {
  page: number; change: (page: number) => void; count?: number; busy: boolean; error: boolean; subject: string
}) {
  return <PaginationControls page={page} change={change} busy={busy} more={!error && count === 30 && page < 10000} subject={subject} />
}
