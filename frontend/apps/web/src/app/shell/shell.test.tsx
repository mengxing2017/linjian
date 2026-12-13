import { rolePermissions } from '../../test/permissions'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { navigationDomains, visibleNavigationKeys } from '../navigation'
import { AppShell, navigation } from './index'
import { contextualHelp, helpHref, pageHelp } from './help'

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', TestResizeObserver)
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }),
})
afterEach(cleanup)
function show(platformAdmin = false) {
  const onNavigate = vi.fn()
  const onLogout = vi.fn().mockResolvedValue(undefined)
  const shell = (active: string, schoolId?: string) => (
    <MemoryRouter>
      <AppShell
        active={active}
        onNavigate={onNavigate}
        username="测试运营"
        platformAdmin={platformAdmin}
        allowedKeys={visibleNavigationKeys(platformAdmin, 'operator', rolePermissions('operator'))}
        onLogout={onLogout}
        schoolId={schoolId}
      >
        <p>学校内容</p>
      </AppShell>
    </MemoryRouter>
  )
  const view = render(shell('posts'))
  return { onNavigate, onLogout, changeActive: (active: string, schoolId?: string) => view.rerender(shell(active, schoolId)) }
}

it('independently expands and collapses all six navigation groups without navigating', () => {
  const { onNavigate } = show(true)
  for (const domain of navigationDomains) {
    const toggle = screen.getByRole('button', { name: domain.label })
    const item = navigation.find((item) => item.domain === domain.key)!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menuitem', { name: item.label })).toBeNull()
  }
  fireEvent.click(screen.getByRole('button', { name: '数据统计' }))
  expect(screen.getByRole('menuitem', { name: '统计概览' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: '内容管理' })).toBeNull()
  expect(onNavigate).not.toHaveBeenCalled()
})

it('reveals the destination group on page changes and preserves group state across compact mode', () => {
  const { changeActive } = show(true)
  fireEvent.click(screen.getByRole('button', { name: '数据统计' }))
  fireEvent.click(screen.getByRole('button', { name: '收起侧栏' }))
  expect(screen.getByRole('menuitem', { name: '统计概览' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }))
  expect(screen.getByRole('button', { name: '数据统计' }).getAttribute('aria-expanded')).toBe('false')
  changeActive('statistics-content')
  expect(screen.getByRole('button', { name: '数据统计' }).getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('menuitem', { name: '内容统计' }).getAttribute('aria-current')).toBe('page')
})
it('shows role-appropriate navigation and routes business selections', () => {
  const { onNavigate } = show()
  expect(screen.queryByRole('menuitem', { name: '学校管理' })).toBeNull()
  expect(screen.getByRole('menuitem', { name: '内容管理' }).getAttribute('aria-current')).toBe(
    'page',
  )
  expect(screen.queryByRole('menuitem', { name: '评论审核' })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: '举报管理' }))
  expect(onNavigate).toHaveBeenCalledWith('cases')
  expect(screen.queryByRole('menuitem', {name:'手机设备'})).toBeNull()

})
it('provides platform management and logout for an administrator', async () => {
  const { onLogout } = show(true)
  expect(screen.getByRole('menuitem', { name: '学校管理' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: '后台账号' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '账号菜单' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '退出登录' }))
  expect(onLogout).toHaveBeenCalledTimes(1)
})
it('opens mobile navigation and closes it with Escape', () => {
  show()
  const toggle = screen.getByRole('button', { name: '打开导航' })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
})
it('collapses the desktop sidebar while keeping the active page and account accessible', () => {
  show()
  fireEvent.click(screen.getByRole('button', { name: '收起侧栏' }))
  expect(document.querySelector('.workspace-shell')?.classList.contains('is-collapsed')).toBe(true)
  expect(screen.getByRole('menuitem', { name: '内容管理' }).getAttribute('aria-current')).toBe(
    'page',
  )
  expect(screen.getByRole('button', { name: '账号菜单' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }))
  expect(document.querySelector('.workspace-shell')?.classList.contains('is-collapsed')).toBe(false)
})

it('opens static help without routing or changing the school selection', () => {
  const { onNavigate } = show()
  expect(screen.getByRole('link', { name: '帮助中心' }).getAttribute('href')).toBe('/docs/')
  const help = screen.getByRole('link', { name: '使用说明' })
  expect(help.getAttribute('href')).toBe('/docs/guide/operator/moderation')
  help.addEventListener('click', (event) => event.preventDefault(), { once: true })
  fireEvent.click(help)
  expect(onNavigate).not.toHaveBeenCalled()
})
it('maps every navigation entry to a fixed manual without business parameters', () => {
  expect(Object.keys(pageHelp).sort()).toEqual(navigation.map((n) => n.key).sort())
  for (const item of navigation) {
    expect(helpHref(item.key)).toMatch(/^\/docs\/guide\/[a-z/-]+(?:#[a-z-]+)?$/)
  }
  expect(helpHref('unknown')).toBe('/docs/guide/')
})

it('opens contextual help without routing or replacing the page and returns focus on close', async () => {
  const { onNavigate, changeActive } = show(true)
  changeActive('school-changes')
  const trigger = screen.getByRole('button', { name: '使用说明' })
  const content = screen.getByText('学校内容')
  trigger.focus()
  fireEvent.click(trigger)
  const drawer = await screen.findByRole('dialog', { name: '换校审核 · 使用说明' })
  expect(within(drawer).getByText(/由系统自动驳回/)).toBeTruthy()
  expect(within(drawer).getByRole('link', { name: '打开完整文档（新标签页）' })).toHaveProperty('target', '_blank')
  expect(screen.getByText('学校内容')).toBe(content)
  expect(onNavigate).not.toHaveBeenCalled()
  fireEvent.keyDown(drawer, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(trigger)
})

it('closes old help when switching schools or pages, and includes school advertisement help', async () => {
  const { changeActive } = show(true)
  changeActive('message-advertisements', 'first')
  fireEvent.click(screen.getByRole('button', { name: '使用说明' }))
  expect(await screen.findByText(/后续新冻结的来源推送消息/)).toBeTruthy()
  changeActive('message-advertisements', 'second')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '使用说明' }))
  await screen.findByRole('dialog')
  changeActive('message-advertisement-reviews')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '使用说明' }))
  expect(await screen.findByText(/不补发历史消息/)).toBeTruthy()
})

it('registers contextual help for all migrated pages with fixed documentation links', () => {
  expect(Object.keys(contextualHelp).sort()).toEqual([
    'blocked-words', 'customer-config', 'group-qrcodes', 'home-banners', 'home-shortcuts', 'legal-documents', 'members', 'message-advertisement-reviews', 'message-advertisements',
    'miniapp-registration-settings', 'miniapp-users', 'official-direct-messages', 'operation-reports', 'platform-blocked-words',
    'school-changes', 'source-bindings', 'source-connections',
  ])
})

it('keeps the page name as a single heading on compact pages without changing other breadcrumbs', () => {
  const { changeActive } = show(true)
  const breadcrumb = () => within(screen.getByRole('main').querySelector('.breadcrumb') as HTMLElement)
  expect(breadcrumb().getAllByRole('listitem').at(-1)?.textContent).toBe(navigation.find(item => item.key === 'posts')?.label)
  changeActive('home-banners')
  expect(breadcrumb().queryByText('首页广告位')).toBeNull()
  expect(screen.getAllByRole('heading', { level: 1, name: '首页广告位' })).toHaveLength(1)
})
