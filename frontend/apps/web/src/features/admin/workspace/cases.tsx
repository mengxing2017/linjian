import { useEffect, useState } from 'react'
import { Button, Drawer, Input, Select, Space } from 'antd'
import { workspace, type CaseManagementView } from './api'
import { RecordList } from './record-list'
import { CaseDetail } from './case-detail'
import { caseColumns, caseStates } from './case-columns'
import { CasePostOriginal, casePostId } from './case-post-original'
import { useSchoolPermission } from './permissions-context'

export function Cases({ school, refresh }: { school: string; refresh: () => Promise<void> }) {
  const [status, setStatus] = useState('')
  const [targetType, setTargetType] = useState('')
  const [createdFrom, setCreatedFrom] = useState('')
  const [createdTo, setCreatedTo] = useState('')
  const can = useSchoolPermission()
  const canOpenOriginal = can('content.case.read') && can('content.post.read')
  const [original, setOriginal] = useState<{ school: string; postId: string }>()
  const postId = canOpenOriginal && original?.school === school ? original.postId : undefined
  useEffect(() => { setOriginal(undefined) }, [school, canOpenOriginal])

  return <>
    <RecordList<CaseManagementView> key={`${school}:${targetType}:${createdFrom}:${createdTo}`} school={school} resource="cases" loader={workspace.cases}
      detailLoader={workspace.caseDetail} loadDetailsFor={record => !!record.comment_id}
      extraQuery={{ kind: 'report', ...(targetType ? { target_type: targetType } : {}), ...(createdFrom ? { created_from: createdFrom } : {}), ...(createdTo ? { created_to: createdTo } : {}) }}
      columns={caseColumns} showCreatedAt={false} scrollWidth={1490} actionWidth={190}
      searchPlaceholder="搜索帖子标题/正文、举报原因或举报人" status={status} onStatusChange={setStatus}
      filters={change => <Space wrap><Select aria-label="处理状态" value={status} onChange={change} style={{ width: 150 }} options={[
        { value: '', label: '全部处理状态' }, ...Object.entries(caseStates).map(([value, label]) => ({ value, label })),
      ]} /><Select aria-label="举报目标" value={targetType} onChange={setTargetType} style={{ width: 130 }} options={[
        { value: '', label: '全部目标' }, { value: 'post', label: '帖子' }, { value: 'comment', label: '评论' },
      ]} /><Input type="date" aria-label="举报开始日期" value={createdFrom} max={createdTo || undefined} onChange={event => setCreatedFrom(event.target.value)} />
        <Input type="date" aria-label="举报结束日期" value={createdTo} min={createdFrom || undefined} onChange={event => setCreatedTo(event.target.value)} /></Space>}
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
