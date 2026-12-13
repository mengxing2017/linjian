import { describe, expect, it } from 'vitest'
import { formatBusinessDateTime } from '../src/pages/user/features/shared/business-date'

describe('business timestamps', () => {
  it.each(['2026-12-13T06:00:30.175614+00:00', '2026-12-13T06:00:30Z', '2026-12-13T14:00:30+08:00', '2026-12-13T14:00:30+08', '2026-12-13T00:30:30-05:30'])('displays %s in Beijing time', value => {
    expect(formatBusinessDateTime(value)).toBe('2026-12-13 14:00:30')
  })
  it('keeps the calendar date across midnight and rejects invalid and offsetless input', () => {
    expect(formatBusinessDateTime('2026-12-31T16:00:00Z')).toBe('2027-01-01 00:00:00')
    expect(formatBusinessDateTime(null, '尚未提交')).toBe('尚未提交')
    expect(formatBusinessDateTime('')).toBe('—')
    for (const value of ['2026-12-13', '2026-12-13T06:00:30', '2026-02-30T06:00:30Z', '2026-12-13T24:00:00Z']) {
      expect(formatBusinessDateTime(value, '尚未提交')).toBe('时间不可用')
    }
  })
})
