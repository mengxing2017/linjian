import { expect, it } from 'vitest'
import { formatContentDate, formatContentDateTime } from '../src/shared/content-date'

it('uses compact numeric content dates in the Shanghai calendar', () => {
  const now = new Date('2026-12-04T00:00:00Z')
  expect(formatContentDate('2026-12-04T10:30:00Z', now)).toBe('12-04')
  expect(formatContentDate('2025-02-03T01:02:00Z', now)).toBe('2025-02-03')
  expect(formatContentDate('2024-02-29T16:00:00Z', now)).toBe('2024-03-01')
  expect(formatContentDate('2025-12-31T16:00:00Z', now)).toBe('01-01')
})
it('recalculates the year at the Shanghai new-year boundary', () => {
  const published = '2026-12-04T00:00:00Z'
  expect(formatContentDate(published, new Date('2026-12-31T15:59:59Z'))).toBe('12-04')
  expect(formatContentDate(published, new Date('2026-12-31T16:00:00Z'))).toBe('2026-12-04')
})
it.each([undefined, null, '', 'invalid', '2026-02-30T12:00:00Z'])('does not invent a date for %s', value => {
  expect(formatContentDate(value)).toBe('日期未知')
})

it('keeps minutes in feed dates and uses the Shanghai year and clock', () => {
  const now = new Date('2026-12-04T00:00:00Z')
  expect(formatContentDateTime('2026-12-04T01:02:00Z', now)).toBe('12-04 09:02')
  expect(formatContentDateTime('2025-12-04T16:05:00Z', now)).toBe('2025-12-05 00:05')
  expect(formatContentDateTime('2025-12-31T16:00:00Z', now)).toBe('01-01 00:00')
  expect(formatContentDateTime('invalid', now)).toBe('日期未知')
})
