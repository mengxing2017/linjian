import { schoolRoleLabel } from './role-label'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar, Breadcrumb, Button, Dropdown, Menu } from 'antd'
import { DownOutlined, RightOutlined, MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons'
import { navigation, navigationDomains } from '../navigation'
import { Link } from 'react-router-dom'
import { PageHelp } from './page-help'
import { SiteBrand, SiteFooter, useSiteTitle } from '../../features/site'

const compactBreadcrumbPages = new Set([
  'group-qrcodes', 'home-entry-config', 'home-banners', 'hot-ranking', 'hot-ranking-settings', 'home-shortcuts', 'operation-reports', 'customer-config', 'feedback',
  'members', 'settings', 'source-connections', 'source-bindings', 'source-outbox', 'miniapp-registration-settings',
])

export function AppShell({
  children,
  active,
  onNavigate,
  username,
  platformAdmin,
  allowedKeys,
  schoolRole,
  schoolId,
  onLogout,
  onProfile,
  pageExtra,
}: {
  children: ReactNode
  active: string
  onNavigate: (key: string) => void
  username: string
  platformAdmin: boolean
  allowedKeys: string[]
  schoolRole?: string
  schoolId?: string
  onLogout: () => Promise<void>
  onProfile?: () => void
  pageExtra?: ReactNode
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [closedDomains, setClosedDomains] = useState<string[]>([])
  const toggle = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const entries = platformAdmin ? navigation : navigation.map(item => item.key === 'members'
    ? { ...item, label: '我的权限', description: '查看本人在当前学校的角色及有效权限。' }
    : item)
  const current = entries.find((item) => item.key === active) ?? {
    domain: 'school',
    label: '学校工作区',
    description: '选择学校后使用已授权的管理功能。',
  }
  useSiteTitle(current.label)
  useEffect(() => {
    setClosedDomains((previous) => previous.filter((domain) => domain !== current.domain))
  }, [active, current.domain])
  useEffect(() => {
    if (!open) return
    sidebar.current?.querySelector<HTMLElement>('.navigation-group-toggle, [role=menuitem]')?.focus()
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  return (
    <div className={`workspace-shell ${collapsed ? 'is-collapsed' : ''}`}>
      <a className="skip-link" href="#workspace-main">
        跳到主要内容
      </a>
      <header className="global-header">
        <SiteBrand className="header-brand" to="/admin" />
        <span className="header-workspace">论坛管理后台</span>
        <div className="header-actions">
          <a className="help-center-link" href="/docs/">
            帮助中心
          </a>
          <Link className="community-link" to="/community">
            校园社区 ↗
          </Link>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                {
                  key: 'role',
                  label: platformAdmin ? '平台管理员' : schoolRoleLabel(schoolRole),
                  disabled: true,
                },
                { type: 'divider' },
                ...(onProfile ? [{ key: 'profile', label: '个人中心' }] : []),
                {
                  key: 'logout',
                  label: signingOut ? '退出中' : '退出登录',
                  danger: true,
                  disabled: signingOut,
                },
              ],
              onClick: async ({ key }) => {
                if (key === 'profile') onProfile?.()
                if (key === 'logout') {
                  setSigningOut(true)
                  try {
                    await onLogout()
                  } finally {
                    setSigningOut(false)
                  }
                }
              },
            }}
          >
            <Button type="text" className="account-trigger" aria-label="账号菜单">
              <Avatar size={28}>{username.trim().charAt(0).toUpperCase() || '?'}</Avatar>
              <span className="header-username">{username}</span>
            </Button>
          </Dropdown>
        </div>
      </header>
      <div className="mobile-bar">
        <Button
          type="text"
          ref={(instance) => {
            toggle.current = instance as HTMLButtonElement | null
          }}
          className="icon-button"
          aria-label="打开导航"
          aria-expanded={open}
          aria-controls="app-sidebar"
          onClick={() => setOpen(!open)}
          icon={<MenuUnfoldOutlined />}
        />
        <span>{navigationDomains.find((d) => d.key === current.domain)?.label}</span>
      </div>
      {open && (
        <Button
          className="nav-scrim"
          aria-label="关闭导航"
          onClick={() => {
            setOpen(false)
            toggle.current?.focus()
          }}
        />
      )}
      <aside ref={sidebar} id="app-sidebar" className={`app-sidebar ${open ? 'open' : ''}`}>
        <nav className="app-navigation" aria-label="运营导航">
          <Menu
            mode="inline"
            inlineCollapsed={collapsed && !open}
            selectedKeys={[active]}
            items={navigationDomains.flatMap(({ key: domain, label: domainLabel }) => {
              const expanded = !closedDomains.includes(domain)
              const compact = collapsed && !open
              const items = entries.filter(
                (item) => !item.hidden && item.domain === domain && allowedKeys.includes(item.key),
              )
              return items.length
                ? [
                    {
                      type: 'group' as const,
                      key: domain,
                      label: compact ? null : <button
                        type="button"
                        className="navigation-group-toggle"
                        aria-label={domainLabel}
                        aria-expanded={expanded}
                        onClick={() => setClosedDomains((previous) => expanded
                          ? [...previous, domain]
                          : previous.filter((key) => key !== domain))}
                      >
                        <span>{domainLabel}</span>
                        <span aria-hidden="true">{expanded ? <DownOutlined /> : <RightOutlined />}</span>
                      </button>,
                      children: (expanded || compact ? items : []).map((item) => ({
                        key: item.key,
                        label: item.label,
                        title: item.label,
                        icon: <span aria-hidden="true">{item.icon}</span>,
                        'aria-current': active === item.key ? ('page' as const) : undefined,
                      })),
                    },
                  ]
                : []
            })}
            onClick={({ key }) => {
              onNavigate(key)
              setOpen(false)
            }}
          />
        </nav>
        <div className="sidebar-footer">
          <Button
            type="text"
            block
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
            onClick={() => setCollapsed(!collapsed)}
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          >
            {!collapsed && '收起导航'}
          </Button>
        </div>
      </aside>
      <div className="workspace-content">
        <main id="workspace-main" className="page-content">
          <div className="page-header">
            <Breadcrumb
              className="breadcrumb"
              items={[
                { title: '论坛管理后台' },
                { title: navigationDomains.find((d) => d.key === current.domain)?.label },
                ...(compactBreadcrumbPages.has(active) ? [] : [{ title: current.label }]),
              ]}
            />
            <header className="page-heading">
              <div className="page-title">
                <h1>{current.label}</h1>
                {!signingOut && <PageHelp key={JSON.stringify([active, schoolId])} active={active} pageTitle={current.label} />}
              </div>
              {pageExtra}
            </header>
          </div>
          <div className="page-body">{children}</div>
        </main>
        <SiteFooter />
      </div>
    </div>
  )
}
