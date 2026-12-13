import { describe, expect, it } from 'vitest'
import { formatAdminDateTime, formatDate, formatLocalDateTime } from './format-date'

describe('localized date display', () => {
  it('normalizes timezone offsets and displays the same instant in local time', () => {
    const expected = new Date('2026-10-21T00:00:00Z').toLocaleString('zh-CN')
    expect(formatDate('2026-10-21T00:00:00Z')).toBe(expected)
    expect(formatDate('2026-10-21T08:00:00+08:00')).toBe(expected)
    expect(formatDate('2026-10-21T08:00:00+08')).toBe(expected)
  })
  it('handles missing and invalid values without displaying Invalid Date', () => {
    for (const value of [undefined, null, '', ' ', 'invalid', {}, 123]) {
      expect(formatDate(value)).toBe('-')
    }
    expect(formatDate(null, '尚未同步')).toBe('尚未同步')
  })
})

describe('absolute timestamp display', () => {
  it.each(['2026-12-13T06:00:30.175614+00:00', '2026-12-13T06:00:30Z', '2026-12-13T14:00:30+08:00', '2026-12-13T14:00:30+08'])('renders the same Beijing second for %s', value => {
    expect(formatAdminDateTime(value)).toBe('2026-12-13 14:00:30')
  })
  it('handles year rollover, midnight, and rejects non-instant or invalid calendar values', () => {
    expect(formatAdminDateTime('2026-12-31T16:00:00Z')).toBe('2027-01-01 00:00:00')
    expect(formatAdminDateTime(null, '尚未提交')).toBe('尚未提交')
    expect(formatAdminDateTime('')).toBe('—')
    for (const value of ['invalid', '2026-12-13', '2026-12-13T06:00:30', '2026-02-30T06:00:30Z', '2026-12-13T24:00:00Z']) {
      expect(formatAdminDateTime(value, '尚未提交')).toBe('时间不可用')
    }
  })
  it('keeps local wall time for local scheduling views', () => {
    const instant = new Date('2026-12-13T06:00:30Z')
    const pad = (part: number) => String(part).padStart(2, '0')
    const expected = `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())} ${pad(instant.getHours())}:${pad(instant.getMinutes())}:${pad(instant.getSeconds())}`
    expect(formatLocalDateTime(instant.toISOString())).toBe(expected)
    expect(formatLocalDateTime(null, '不限制')).toBe('不限制')
    expect(formatLocalDateTime('invalid', '不限制')).toBe('时间不可用')
  })
})
