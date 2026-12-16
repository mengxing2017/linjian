import { Alert, Button, Drawer, Image, Input, Select, Space, Table } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { verifications, type Application } from './api/client'

const statusNames = { pending: '待审核', approved: '已通过', rejected: '已驳回', withdrawn: '已撤回' }
const materialNames = { student: '学生证明', license: '营业执照', portrait: '身份证人像面', emblem: '身份证国徽面' }
const errorText = (value: unknown) => value instanceof Error ? value.message : '操作失败，请重试'

export function VerificationQueue({ reviewer, schools }: { reviewer: string; schools: { id: string; name: string }[] }) {
  const [filters, setFilters] = useState({ status: 'pending', kind: '', school: '', page: 1 })
  const [selected, setSelected] = useState<Application>()
  const [reason, setReason] = useState('')
  const [number, setNumber] = useState('')
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const queue = useQuery({ queryKey: ['verifications', reviewer, filters], queryFn: () => verifications.list(filters) })
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    void action().catch(failure => setError(errorText(failure))).finally(() => setBusy(false))
  }

  function close() {
    setSelected(undefined)
    setPreview('')
    setNumber('')
    setReason('')
  }

  async function inspect(id: string) {
    setPreview('')
    setNumber('')
    setSelected(await verifications.detail(id, true))
  }

  function decide(decision: 'approved' | 'rejected' | 'revoked') {
    if (!selected) return
    run(async () => {
      if (decision === 'revoked' && selected.qualification_id) await verifications.revoke(selected.qualification_id, reason)
      if (decision !== 'revoked') await verifications.decide(selected, decision, reason)
      close()
      await queue.refetch()
    })
  }

  return <Space direction="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Select aria-label="学校" style={{ minWidth: 160 }} value={filters.school} options={[{ value: '', label: '全部学校' }, ...schools.map(school => ({ value: school.id, label: school.name }))]} onChange={school => setFilters({ ...filters, school, page: 1 })} />
      <Select aria-label="认证类型" value={filters.kind} options={[{ value: '', label: '全部类型' }, { value: 'student', label: '学生认证' }, { value: 'merchant', label: '商家认证' }]} onChange={kind => setFilters({ ...filters, kind, page: 1 })} />
      <Select aria-label="申请状态" value={filters.status} options={[{ value: '', label: '全部状态' }, ...Object.entries(statusNames).map(([value, label]) => ({ value, label }))]} onChange={status => setFilters({ ...filters, status, page: 1 })} />
      <Button onClick={() => void queue.refetch()}>刷新</Button>
    </Space>
    {queue.error && <Alert type="error" message={errorText(queue.error)} />}
    {!selected && error && <Alert type="error" message={error} />}
    <Table<Application> rowKey="id" loading={queue.isPending} dataSource={queue.data?.items ?? []} pagination={false} columns={[
      { title: '申请人', dataIndex: 'applicant' }, { title: '学校', dataIndex: 'school_name' },
      { title: '类型', render: (_, item) => item.kind === 'student' ? '学生认证' : '商家认证' },
      { title: '状态', render: (_, item) => statusNames[item.status] },
      { title: '提交时间', render: (_, item) => new Date(item.submitted_at).toLocaleString() },
      { title: '截止时间', render: (_, item) => new Date(item.deadline).toLocaleString() },
      { title: '操作', render: (_, item) => <Button disabled={busy} onClick={() => run(() => inspect(item.id))}>查看</Button> },
    ]} />
    <Space><Button disabled={filters.page === 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>上一页</Button><Button disabled={!queue.data?.page?.has_more} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>下一页</Button></Space>
    <Drawer title="认证申请" open={!!selected} onClose={busy ? undefined : close} width={580}>
      {selected && <Space direction="vertical" style={{ width: '100%' }}>
        <strong>{selected.applicant} · {selected.school_name}</strong>
        <span>{statusNames[selected.status]} {selected.reason}</span>
        {error && <Alert type="error" message={error} action={<Button disabled={busy} onClick={() => run(() => inspect(selected.id))}>刷新详情</Button>} />}
        {selected.status === 'pending' && <Alert type="info" message={selected.kind === 'student'
          ? '核对学校和本人学号。证明图片未载明学号或与填报不一致时，驳回申请。'
          : '核对执照字段、法定代表人或经营者姓名和证件有效期。必要信息不清晰或不一致时，驳回申请。'} />}
        {selected.business && <dl><dt>主体名称</dt><dd>{selected.business.name}</dd><dt>税号</dt><dd>{selected.business.tax_number}</dd><dt>营业地址</dt><dd>{selected.business.address}</dd><dt>经营范围</dt><dd>{selected.business.scope}</dd></dl>}
        {selected.kind === 'student' && (selected.status === 'pending' || selected.qualification_id) && <Button disabled={busy} onClick={() => run(async () => setNumber((await verifications.number(selected.id)).student_number))}>查看学号</Button>}
        {number && <span>{number}</span>}
        <Space wrap>{selected.materials.map(material => <Button key={material.id} disabled={busy} onClick={() => run(async () => setPreview(URL.createObjectURL(new Blob([await verifications.preview(material.id, true)], { type: 'image/png' }))))}>{materialNames[material.purpose]}</Button>)}</Space>
        {preview && <Image src={preview} alt="认证材料" />}
        {(selected.status === 'pending' || selected.qualification_id) && <Input.TextArea aria-label="处理原因" placeholder="驳回或撤销时填写原因，请勿填写证件号码" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />}
        {selected.status === 'pending' && <Space><Button type="primary" disabled={busy} onClick={() => decide('approved')}>通过</Button><Button danger disabled={busy || !reason.trim()} onClick={() => decide('rejected')}>驳回</Button></Space>}
        {selected.qualification_id && <Button danger disabled={busy || !reason.trim()} onClick={() => decide('revoked')}>撤销资格</Button>}
      </Space>}
    </Drawer>
  </Space>
}
