import { useId, useRef, useState } from 'react'
import { Button, Drawer, Space, Tooltip, Typography } from 'antd'
import { QuestionCircleOutlined } from '@ant-design/icons'
import { contextualHelp, helpHref } from './help'

export function PageHelp({ active, pageTitle }: { active: string; pageTitle: string }) {
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const sections = contextualHelp[active]
  const href = helpHref(active)
  return <>
    {sections ? <Button ref={trigger} type="text" title="使用说明" aria-label="使用说明" aria-haspopup="dialog" icon={<QuestionCircleOutlined />} onClick={() => setOpen(true)} />
      : <Tooltip title="使用说明" trigger={['hover', 'focus']}><Button type="text" aria-label="使用说明" href={href} icon={<QuestionCircleOutlined />} /></Tooltip>}
    {sections && <Drawer aria-labelledby={titleId} title={<span id={titleId}>{pageTitle} · 使用说明</span>} open={open} size="min(420px, 100vw)" destroyOnHidden
      closable={false} extra={<Button ref={closeButton} size="small" onClick={() => setOpen(false)}>关闭说明</Button>}
      onClose={() => setOpen(false)} afterOpenChange={visible => { (visible ? closeButton : trigger).current?.focus() }}
      footer={<Typography.Link href={href} target="_blank" rel="noopener noreferrer">打开完整文档（新标签页）</Typography.Link>}>
      <Space orientation="vertical" size="middle">
        {sections.map(section => <section key={section.title}>
          <Typography.Title level={5}>{section.title}</Typography.Title>
          <Typography.Text>{section.text}</Typography.Text>
        </section>)}
      </Space>
    </Drawer>}
  </>
}
