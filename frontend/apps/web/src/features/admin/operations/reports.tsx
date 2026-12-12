import { useState } from 'react'
import { Alert, Button, Input, Select, Space, Table } from 'antd'
import { serviceApi, type OperationReport } from './api'
import { useSchoolPermission } from '../workspace/permissions-context'
import { toBeijingInput } from '../../../shared/beijing-time'
export function OperationReports({school}:{school?:string}) {
  const can=useSchoolPermission()
  const [resource,setResource]=useState(''),[placement,setPlacement]=useState(''),[schools,setSchools]=useState('')
  const [start,setStart]=useState(''),[end,setEnd]=useState(''),[report,setReport]=useState<OperationReport>(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  async function generate(){setBusy(true);setError('');setReport(undefined);try{setReport(await serviceApi.report(school,`${start}T00:00:00+08:00`,`${end}T00:00:00+08:00`,{resource_id:resource||undefined,placement:placement||undefined,school_ids:school?[]:schools.split(',').map(value=>value.trim()).filter(Boolean)}))}catch(cause){setError(cause instanceof Error?cause.message:'报告生成失败')}finally{setBusy(false)}}
  async function download(){if(!report)return;try{const response=await serviceApi.exportReport(school,report.id);const url=URL.createObjectURL(new Blob([response],{type:'text/csv;charset=utf-8'}));const anchor=document.createElement('a');anchor.href=url;anchor.download='linjian-operation-report.csv';anchor.click();URL.revokeObjectURL(url)}catch(cause){setError(cause instanceof Error?cause.message:'导出失败')}}
  return <section><h2>运营效果报告</h2><Space><label>开始日<input type="date" value={start} onChange={event=>setStart(event.target.value)}/></label><label>结束日（不包含）<input type="date" value={end} onChange={event=>setEnd(event.target.value)}/></label><Button loading={busy} disabled={!start||!end} onClick={()=>void generate()}>生成报告</Button>{(!school||can('operation.report.export'))&&<Button disabled={!report} onClick={()=>void download()}>导出 CSV</Button>}</Space>
    <p>结束日当天不计入统计。例如查询 11 月 1 日全天，结束日选 11 月 2 日。</p>
    <Space wrap>{!school&&<label>学校 ID（逗号分隔，留空全部）<Input value={schools} onChange={event=>setSchools(event.target.value)}/></label>}<label>入口 ID<Input value={resource} onChange={event=>setResource(event.target.value)}/></label><label>展示位置<Select style={{width:160}} allowClear value={placement||undefined} options={Object.entries({home_banner:'首页横幅',home_shortcut:'首页快捷入口',more_services:'更多服务',service_detail:'服务详情'}).map(([value,label])=>({value,label}))} onChange={value=>setPlacement(value??'')}/></label></Space>
    {report?.report.coverage&&<Alert type="info" title={report.report.coverage.notice} description={`可查询的数据从 ${toBeijingInput(report.report.coverage.available_from).replace('T',' ')}（北京时间）开始。${report.report.coverage.partial?'所选日期中有部分时间没有历史数据。':'所选日期均在可查询的时间范围内。'}`}/>}
    {error&&<Alert type="error" title={error}/>}<p>{report?.report.notice??'按北京时间每天统计。点击或操作成功，不代表已成交或服务已完成。'}</p>
    {report&&<p>本次报告生成后 10 分钟内可查看和导出，过期后请重新生成。</p>}
    {report&&<><p>曝光：{report.report.summary.views}；点击：{report.report.summary.clicks}；点击率：{report.report.summary.ctr===null?'不可计算':`${(report.report.summary.ctr*100).toFixed(2)}%`}</p><h3>日趋势</h3><Table rowKey="day" pagination={{pageSize:10}} dataSource={report.report.trends} columns={[{title:'日期',dataIndex:'day'},{title:'曝光',dataIndex:'views'},{title:'点击',dataIndex:'clicks'},{title:'点击率',render:(_,row)=>row.ctr===null?'不可计算':`${(row.ctr*100).toFixed(2)}%`}]}/><h3>入口与渠道明细</h3></>}
    <Table rowKey={row=>`${row.day}:${row.school_id}:${row.resource_id}:${row.channel}:${row.target_version}:${row.dimension_key}`} dataSource={report?.report.rows} pagination={{current:report?.report.pagination.page??1,pageSize:report?.report.pagination.size??30,total:report?.report.pagination.total??0,showSizeChanger:false,onChange:page=>{if(report)void serviceApi.readReport(school,report.id,page).then(setReport).catch(cause=>setError(cause instanceof Error?cause.message:'分页失败'))}}} scroll={{x:1600}} columns={[
      {title:'日期',dataIndex:'day'},{title:'入口',render:(_,row)=>row.dimensions.title},{title:'访问方式',dataIndex:'channel'},
      ...['views','clicks','api_success','cancel','fail','copy_success','qr_displayed','webview_loaded','webview_failed','unreported'].map(key=>({title:({views:'曝光',clicks:'点击',api_success:'接口调用成功',cancel:'取消',fail:'失败',copy_success:'复制成功',qr_displayed:'二维码展示',webview_loaded:'H5 加载',webview_failed:'H5 加载失败',unreported:'未回传'} as Record<string,string>)[key],dataIndex:key})),
      ...(['success_rate','cancel_rate','webview_load_rate'] as const).map(key=>({title:({success_rate:'已回传动作成功率',cancel_rate:'已回传取消率',webview_load_rate:'已观察 H5 加载率'})[key],render:(_:unknown,row:OperationReport['report']['rows'][number])=>row[key]===null?'不可计算':`${(row[key]*100).toFixed(2)}%`})),
    ]}/>
  </section>
}
