import { useState } from 'react'
import { Button } from 'antd'
import { workspace, type CaseManagementView } from './api'
import { caseColumns } from './case-columns'
import { CaseDetail } from './case-detail'
import { RecordList } from './record-list'

export function CommentCases({ school, id, count, refresh }: { school: string; id: string; count: number; refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  return <section className="detail-section">
    <Button onClick={() => setOpen(!open)}>{open ? '收起关联举报' : `查看关联举报（${count}）`}</Button>
    {open && <RecordList<CaseManagementView> school={school} resource="cases" columns={caseColumns}
      loader={workspace.cases} detailLoader={workspace.caseDetail}
      extraQuery={{ target_type: 'comment', comment_id: id }} showCreatedAt={false}
      detail={props => <CaseDetail {...props} school={school} refresh={refresh} />} />}
  </section>
}
