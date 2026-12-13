const instantPattern = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?(?:Z|([+-])([01]\d|2[0-3])(?::([0-5]\d))?)$/
const pad = (part: number) => String(part).padStart(2, '0')

export function formatBusinessDateTime(value: string | null | undefined, empty = '—'): string {
  if (!value?.trim()) return empty
  const match = instantPattern.exec(value)
  if (!match) return '时间不可用'
  const [, day, hour, minute, second, sign, offsetHour, offsetMinute] = match
  const calendar = new Date(`${day}T00:00:00Z`)
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return '时间不可用'
  const offset = sign ? (sign === '-' ? -1 : 1) * (Number(offsetHour) * 60 + Number(offsetMinute ?? 0)) : 0
  const time = new Date(calendar.getTime() + ((Number(hour) * 60 + Number(minute) - offset + 480) * 60 + Number(second)) * 1000)
  return `${String(time.getUTCFullYear()).padStart(4, '0')}-${pad(time.getUTCMonth() + 1)}-${pad(time.getUTCDate())} ${pad(time.getUTCHours())}:${pad(time.getUTCMinutes())}:${pad(time.getUTCSeconds())}`
}
