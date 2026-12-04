import { useEffect, useReducer } from 'react'

const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

/** Compact publication/comment date, using the same calendar year in every client. */
export function formatContentDate(value: string | null | undefined, now = new Date()): string {
  if (!value?.trim()) return '日期未知'
  const day = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value)?.[1]
  if (!day) return '日期未知'
  const calendarDay = new Date(`${day}T00:00:00Z`)
  if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== day) return '日期未知'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(now.getTime())) return '日期未知'
  const parts = (input: Date) => Object.fromEntries(calendar.formatToParts(input).map(part => [part.type, part.value]))
  const current = parts(now), target = parts(date)
  return `${target.year === current.year ? '' : `${target.year}-`}${target.month}-${target.day}`
}

/** Re-evaluate the current year when a long-lived tab becomes visible again. */
export function useContentDateRefresh() {
  const [, refresh] = useReducer(value => value + 1, 0)
  useEffect(() => {
    const resume = () => { if (document.visibilityState !== 'hidden') refresh() }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])
}

/** Publication time for feed headers, retaining minute precision. */
export function formatContentDateTime(value: string | null | undefined, now = new Date()): string {
  const day = formatContentDate(value, now)
  if (day === '日期未知') return day
  const local = new Date(new Date(value!).getTime() + 8 * 60 * 60 * 1000)
  return `${day} ${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`
}
