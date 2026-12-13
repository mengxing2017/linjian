import { Card, Tabs, type TabsProps } from 'antd'

export function AdminPageTabs(props: Omit<TabsProps, 'type' | 'size' | 'tabPlacement' | 'tabPosition'>) {
  return <Card style={{ minWidth: 0 }}><Tabs {...props} type="line" size="middle" tabPlacement="top" /></Card>
}
