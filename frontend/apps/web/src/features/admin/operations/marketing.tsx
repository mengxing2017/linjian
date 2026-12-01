import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Space, Switch, Table } from 'antd'
import { serviceApi } from './api'
import { useSchoolPermission } from '../workspace/permissions-context'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
export function SchoolMarketing({school}:{school:string}) {
  const can=useSchoolPermission(),[error,setError]=useState('')
  const capture = useOperationScope(school)
  const pending = useRef(false)
  const query=useQuery({queryKey:['linjian','school-marketing-settings',school],queryFn:()=>serviceApi.marketingSettings(school)})
  async function change(id: string, revision: number, enabled: boolean) {
    if (pending.current) return
    const active = capture()
    pending.current = true; setError('')
    try {
      await serviceApi.marketingSetting(school, id, revision, enabled)
      if (!active()) return
      notifySuccess('本校营销位设置已保存')
      await refreshAfterWrite(() => query.refetch(), () => { if (active()) setError('本校营销位设置已保存，列表刷新失败，请刷新查看') })
    } catch (failure) { if (active()) setError(failure instanceof Error ? failure.message : '保存失败') }
    finally { pending.current = false }
  }
  return <section><h2>本校官方营销</h2><p>只启停平台已核验单元，不能修改官方单元或配置站外链接。数据为客户端生命周期，不是官方结算收入。</p>
    {(error||query.error)&&<Alert type="error" title={error||query.error?.message}/>}
    <Table rowKey="id" dataSource={query.data?.items} pagination={false} columns={[
      {title:'营销位',dataIndex:'name'},{title:'形态',dataIndex:'format'},{title:'平台状态',render:(_,row)=>row.available?'可用':'已停用'},
      {title:'本校启用',render:(_,row)=><Switch aria-label={`启用营销位：${row.name}`} checked={row.enabled} disabled={!can('operation.marketing.update')||!row.available} onChange={enabled=>void change(row.id,row.revision,enabled)}/>},
    ]}/><Space><Button onClick={()=>void query.refetch()}>刷新</Button></Space>
  </section>
}
