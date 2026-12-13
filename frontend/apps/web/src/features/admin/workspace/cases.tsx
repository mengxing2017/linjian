import { useEffect, useState } from 'react'
import { Button, Drawer, Select } from 'antd'
import { workspace, type CaseManagementView } from './api'
import { RecordList } from './record-list'
import { CaseDetail } from './case-detail'
import { caseColumns, caseStates } from './case-columns'
import { CasePostOriginal, casePostId } from './case-post-original'
import { useSchoolPermission } from './permissions-context'

export function Cases({ school, refresh }: { school: string; refresh: () => Promise<void> }) {
  const [status, setStatus] = useState('')
  const can = useSchoolPermission()
  const canOpenOriginal = can('content.case.read') && can('content.post.read')
  const [original, setOriginal] = useState<{ school: string; postId: string }>()
  const postId = canOpenOriginal && original?.school === school ? original.postId : undefined
  useEffect(() => { setOriginal(undefined) }, [school, canOpenOriginal])

  return <>
    <RecordList<CaseManagementView> key={school} school={school} resource="cases" loader={workspace.cases} extraQuery={{kind:'report'}}
      columns={caseColumns} showCreatedAt={false} scrollWidth={1490} actionWidth={190}
      searchPlaceholder="搜索帖子标题/正文、举报原因或举报人" status={status} onStatusChange={setStatus}
      filters={change => <Select aria-label="处理状态" value={status} onChange={change} style={{ width: 150 }} options={[
        { value: '', label: '全部处理状态' }, ...Object.entries(caseStates).map(([value, label]) => ({ value, label })),
      ]} />}
      rowActions={record => {
        const target = casePostId(record, school)
        if (!target || !canOpenOriginal) return null
        return <Button type="link" onClick={() => setOriginal({ school, postId: target })}>查看原文</Button>
      }}
      detail={props => <CaseDetail {...props} school={school} refresh={refresh} />} />
    <Drawer title="帖子原文" size="large" open={!!postId} onClose={() => setOriginal(undefined)}>
      {postId && <CasePostOriginal key={`${school}:${postId}`} school={school} postId={postId} />}
    </Drawer>
  </>
}
