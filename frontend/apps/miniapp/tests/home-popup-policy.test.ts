import { expect, it } from 'vitest'
import type { HomePopupCandidate } from '../src/features/operations/api'
import { automaticHomePopups, readPopupHistory, sortHomePopups } from '../src/features/operations/home-popup-policy'

const now = Date.parse('2026-12-16T16:00:00Z')
const popup = (id: string, overrides: Partial<HomePopupCandidate> = {}): HomePopupCandidate => ({
  id, school_id: 'school', title: id, content: '公告', style: 'text', publication: 1, reminder: 1,
  alt: '', action_label: '', image_url: null, action: { kind: 'none' }, action_available: true,
  priority: 0, sort_order: 0, starts_at: null, ends_at: null, strategy: 'daily', interval_days: 1, ...overrides,
})

it('ranks the current school first and falls back to platform when the school has no eligible popup', () => {
  const local = popup('local'), platform = popup('default', { school_id: null, priority: 20 })
  expect(sortHomePopups([platform, local]).map(row => row.id)).toEqual(['local', 'default'])
  expect(automaticHomePopups([platform, local], now, 0, row => row === local ? now : 0)).toEqual([platform])
})

it('resets the automatic daily cap at Shanghai midnight and excludes the end instant', () => {
  const active = popup('active', { starts_at: new Date(now).toISOString() })
  const expired = popup('expired', { ends_at: new Date(now).toISOString() })
  expect(automaticHomePopups([active, expired], now, now - 1, () => now - 1)).toEqual([active])
  expect(automaticHomePopups([active], now + 1, now, () => 0)).toEqual([])
})

it('ignores old QR frequency keys and remembers the current reminder only', () => {
  const candidate = popup('qr', { style: 'qrcode', publication: 5, strategy: 'once' })
  const read = (key: string) => key.includes('group-qrcode') || key.endsWith(':qr:1') ? now - 1 : undefined
  expect(readPopupHistory('user', 'school', candidate, key => key.includes('group-qrcode') ? now - 1 : undefined)).toBe(0)
  expect(readPopupHistory('user', 'school', candidate, read)).toBe(now - 1)
  expect(readPopupHistory('user', 'school', { ...candidate, reminder: 2 }, read)).toBe(0)
})
