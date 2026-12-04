import { expect, it } from 'vitest'
import { formatContentDate, formatContentDateTime } from './content-date'

it('formats compact dates using the current Shanghai calendar year', () => {
  const now = new Date('2026-12-04T00:00:00Z')
  expect(formatContentDate('2026-02-03T10:12:00Z', now)).toBe('02-03')
  expect(formatContentDate('2025-02-03T10:12:00Z', now)).toBe('2025-02-03')
  expect(formatContentDate('2025-12-31T16:00:00Z', now)).toBe('01-01')
  expect(formatContentDate('2024-02-29T00:00:00Z', now)).toBe('2024-02-29')
  expect(formatContentDate('2026-02-30T00:00:00Z', now)).toBe('日期未知')
  expect(formatContentDate('2025-02-29', now)).toBe('日期未知')
  expect(formatContentDate('2024-02-29', now)).toBe('2024-02-29')
  expect(formatContentDate(undefined, now)).toBe('日期未知')
  expect(formatContentDate('not a date', now)).toBe('日期未知')
})

it('keeps minutes in feed dates and uses the Shanghai year and clock', () => {
  const now = new Date('2026-12-04T00:00:00Z')
  expect(formatContentDateTime('2026-12-04T01:02:00Z', now)).toBe('12-04 09:02')
  expect(formatContentDateTime('2025-12-04T16:05:00Z', now)).toBe('2025-12-05 00:05')
  expect(formatContentDateTime('2025-12-31T16:00:00Z', now)).toBe('01-01 00:00')
  expect(formatContentDateTime('invalid', now)).toBe('日期未知')
})
