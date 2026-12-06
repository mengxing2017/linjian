/** Compact content dates use the forum's calendar day, independent of device timezone. */
export function formatContentDate(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return '日期未知'
  const calendar = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!calendar) return '日期未知'
  const calendarDay = new Date(Date.UTC(Number(calendar[1]), Number(calendar[2]) - 1, Number(calendar[3])))
  if (calendarDay.getUTCFullYear() !== Number(calendar[1]) || calendarDay.getUTCMonth() + 1 !== Number(calendar[2]) || calendarDay.getUTCDate() !== Number(calendar[3])) return '日期未知'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(now.getTime())) return '日期未知'
  const parts = (input: Date) => {
    const local = new Date(input.getTime() + 8 * 60 * 60 * 1000)
    return [local.getUTCFullYear(), String(local.getUTCMonth() + 1).padStart(2, '0'), String(local.getUTCDate()).padStart(2, '0')] as const
  }
  const [year, month, day] = parts(date)
  return `${year === parts(now)[0] ? '' : `${year}-`}${month}-${day}`
}

/** Publication time for feed headers, retaining minute precision. */
export function formatContentDateTime(value: string | null | undefined, now = new Date()): string {
  const day = formatContentDate(value, now)
  if (day === '日期未知') return day
  const local = new Date(new Date(value!).getTime() + 8 * 60 * 60 * 1000)
  return `${day} ${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`
}

export function formatContentTime(value: string | null | undefined, now = new Date()): string {
  const absolute = formatContentDateTime(value, now)
  if (absolute === '日期未知') return absolute
  const elapsed = now.getTime() - new Date(value!).getTime()
  if (elapsed < -120000 || elapsed >= 86400000) return absolute
  if (elapsed < 60000) return '刚刚'
  if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)}分钟前`
  return `${Math.floor(elapsed / 3600000)}小时前`
}

export function formatContentTimestamp(value: string | null | undefined): string {
  if (formatContentDate(value) === '日期未知') return '日期未知'
  const local = new Date(new Date(value!).getTime() + 8 * 60 * 60 * 1000)
  const year = local.getUTCFullYear()
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${year}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}（北京时间）`
}
