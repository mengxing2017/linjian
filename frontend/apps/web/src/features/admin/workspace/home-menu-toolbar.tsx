import { DownOutlined, FilterOutlined, PlusOutlined, SettingOutlined } from '@ant-design/icons'
import { Badge, Button, Dropdown, Input, Popover, Select, Space, type MenuProps } from 'antd'
import { useRef, useState, type ComponentRef, type Ref } from 'react'
import type { HomeMenuQuery } from './api'

export const menuOptions = [
  { value: 'shown', label: '显示' },
  { value: 'hot', label: '显示并作为热门标签' },
  { value: 'hidden', label: '隐藏' },
] as const
export const enableOptions = [
  { value: 'enabled', label: '启用' },
  { value: 'pending', label: '待审核' },
  { value: 'disabled', label: '停用' },
] as const
export const sourceOptions = [
  { value: 'admin', label: '后台配置' },
  { value: 'user', label: '用户创建' },
] as const

type Filters = Pick<HomeMenuQuery, 'menu_status' | 'source_type' | 'enable_status'>

export function HomeMenuToolbar({ query, busy, canEdit, onQuery, onSettings, onAdd, actions, moreRef }: {
  query: HomeMenuQuery
  busy: boolean
  canEdit: boolean
  onQuery: (query: HomeMenuQuery) => void
  onSettings: () => void
  onAdd: () => void
  actions: NonNullable<MenuProps['items']>
  moreRef: Ref<ComponentRef<typeof Button>>
}) {
  const [search, setSearch] = useState(query.search ?? '')
  const [panel, setPanel] = useState<'filters' | 'more'>()
  const [draft, setDraft] = useState<Filters>({})
  const filterButton = useRef<ComponentRef<typeof Button>>(null)
  const select = useRef<ComponentRef<typeof Select>>(null)
  const count = [query.menu_status, query.source_type, query.enable_status].filter(Boolean).length

  function updateFilters(filters: Filters) {
    setPanel(undefined)
    filterButton.current?.focus()
    onQuery({ search: query.search, ...filters, page: 1 })
  }

  return <div className="home-menu-toolbar" role="group" aria-label="标签工具栏">
    <div className="home-menu-toolbar-group">
      <Input.Search className="home-menu-search" aria-label="搜索标签名称" placeholder="搜索标签名称" allowClear value={search} disabled={busy}
        onChange={event => setSearch(event.target.value)}
        onSearch={value => onQuery({ ...query, search: value.trim() || undefined, page: 1 })} />
      <Popover title="筛选标签" trigger="click" placement="bottomLeft" open={panel === 'filters'} destroyOnHidden
        afterOpenChange={open => { if (open) select.current?.focus() }}
        onOpenChange={open => {
          if (open) {
            setDraft({ menu_status: query.menu_status, source_type: query.source_type, enable_status: query.enable_status })
            setPanel('filters')
          } else setPanel(current => current === 'filters' ? undefined : current)
        }}
        content={<div className="home-menu-filter-panel" onKeyDown={event => {
          if (event.key === 'Escape' && !(event.target as HTMLElement).closest('[aria-expanded="true"]')) {
            setPanel(undefined)
            filterButton.current?.focus()
          }
        }}>
          <label>菜单状态<Select ref={select} aria-label="菜单状态筛选" allowClear value={draft.menu_status} options={[...menuOptions]}
            onChange={menu_status => setDraft({ ...draft, menu_status })} /></label>
          <label>来源<Select aria-label="来源筛选" allowClear value={draft.source_type} options={[...sourceOptions]}
            onChange={source_type => setDraft({ ...draft, source_type })} /></label>
          <label>启用状态<Select aria-label="启用状态筛选" allowClear value={draft.enable_status} options={[...enableOptions]}
            onChange={enable_status => setDraft({ ...draft, enable_status })} /></label>
          <Space>
            <Button onClick={() => updateFilters({})}>重置筛选</Button>
            <Button type="primary" onClick={() => updateFilters(draft)}>应用筛选</Button>
          </Space>
        </div>}>
        <Button ref={filterButton} disabled={busy} icon={<FilterOutlined />} aria-expanded={panel === 'filters'}
          onKeyDown={event => { if (event.key === 'Escape' && panel === 'filters') setPanel(undefined) }}
          aria-label={count ? `筛选（${count} 项已应用）` : '筛选'}>筛选{count > 0 && <Badge count={count} color="blue" />}</Button>
      </Popover>
    </div>
    <div className="home-menu-toolbar-group">
      <Button disabled={busy} icon={<SettingOutlined aria-hidden="true" />} onClick={onSettings}>默认菜单</Button>
      <Dropdown trigger={['click']} placement="bottomRight" autoFocus menu={{ items: actions, onClick: () => setPanel(undefined) }}
        open={panel === 'more'} onOpenChange={open => setPanel(current => open ? 'more' : current === 'more' ? undefined : current)}>
        <Button ref={moreRef} disabled={busy} aria-haspopup="menu" aria-expanded={panel === 'more'}>更多<DownOutlined aria-hidden="true" /></Button>
      </Dropdown>
      {canEdit && <Button type="primary" disabled={busy} icon={<PlusOutlined aria-hidden="true" />} onClick={onAdd}>添加标签</Button>}
    </div>
  </div>
}
