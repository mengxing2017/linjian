import { expect, it } from 'vitest'
import { formatContentDate, formatContentDateTime, formatContentTime, formatContentTimestamp } from '../src/shared/content-date'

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

it.each([
  ['2026-12-06T09:55:00+08:00', '刚刚'],
  ['2026-12-06T09:54:01+08:00', '刚刚'],
  ['2026-12-06T09:54:00+08:00', '1分钟前'],
  ['2026-12-06T08:55:01+08:00', '59分钟前'],
  ['2026-12-06T08:55:00+08:00', '1小时前'],
  ['2026-12-05T21:37:00+08:00', '12小时前'],
  ['2026-12-05T09:55:01+08:00', '23小时前'],
  ['2026-12-05T09:55:00+08:00', '12-05 09:55'],
  ['2025-12-05T09:55:00+08:00', '2025-12-05 09:55'],
  ['2026-12-06T09:57:00+08:00', '刚刚'],
  ['2026-12-06T09:57:01+08:00', '12-06 09:57'],
  ['2027-01-01T00:00:00+08:00', '2027-01-01 00:00'],
])('formats content time %s as %s at the exact boundaries', (value, expected) => {
  expect(formatContentTime(value, new Date('2026-12-06T09:55:00+08:00'))).toBe(expected)
})

it('uses elapsed instants across midnight, month, year and timezone offsets', () => {
  const now = new Date('2027-01-01T00:05:00+08:00')
  expect(formatContentTime('2026-12-31T23:55:00+08:00', now)).toBe('10分钟前')
  expect(formatContentTime('2026-12-31T15:55:00Z', now)).toBe('10分钟前')
  expect(formatContentTime('2026-11-30T23:55:00+08:00', new Date('2026-12-01T00:05:00+08:00'))).toBe('10分钟前')
  expect(formatContentTimestamp('2026-12-31T16:05:00Z')).toBe('2027-01-01 00:05（北京时间）')
})

it.each([undefined, null, '', 'invalid', '2026-02-30T12:00:00Z'])('keeps invalid relative and full timestamps unknown for %s', value => {
  expect(formatContentTime(value)).toBe('日期未知')
  expect(formatContentTimestamp(value)).toBe('日期未知')
})

it('does not calculate relative time with an invalid clock', () => {
  expect(formatContentTime('2026-12-06T00:00:00Z', new Date(NaN))).toBe('日期未知')
})
