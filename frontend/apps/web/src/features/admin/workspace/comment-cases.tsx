import { useState } from 'react'
import { Button } from 'antd'
import { Cases } from './cases'

export function CommentCases({ school, id, count, refresh }: { school: string; id: string; count: number; refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  return <section className="detail-section">
    <Button onClick={() => setOpen(!open)}>{open ? '收起关联举报' : `查看关联举报（${count}）`}</Button>
    {open && <Cases school={school} commentId={id} refresh={refresh} />}
  </section>
}
