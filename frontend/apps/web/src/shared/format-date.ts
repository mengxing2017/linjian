/** Match the reference frontend: localized date/time in the browser's timezone. */
export function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const date = new Date(value.replace(/(T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2})$/, '$1:00'))
  return Number.isNaN(date.getTime()) ? undefined : date
}

export function formatDate(value: unknown, empty = '-'): string {
  return parseDate(value)?.toLocaleString('zh-CN') ?? empty
}

const instantPattern = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3])(?::[0-5]\d)?)$/
const dateTimeOptions = {
  calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
} as const
const beijingDateTime = new Intl.DateTimeFormat('zh-CN', { ...dateTimeOptions, timeZone: 'Asia/Shanghai' })
const localDateTime = new Intl.DateTimeFormat('zh-CN', dateTimeOptions)

function formatInstant(value: unknown, empty: string, formatter: Intl.DateTimeFormat): string {
  if (value == null || (typeof value === 'string' && !value.trim())) return empty
  if (typeof value !== 'string') return '时间不可用'
  const day = instantPattern.exec(value)?.[1]
  const calendarDay = day && parseDate(`${day}T00:00:00Z`)
  const instant = calendarDay && calendarDay.toISOString().slice(0, 10) === day ? parseDate(value) : undefined
  if (!instant) return '时间不可用'
  const { year, month, day: localDay, hour, minute, second } = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]))
  return `${year.padStart(4, '0')}-${month}-${localDay} ${hour}:${minute}:${second}`
}

export function formatAdminDateTime(value: unknown, empty = '—'): string {
  return formatInstant(value, empty, beijingDateTime)
}

export function formatLocalDateTime(value: unknown, empty = '—'): string {
  return formatInstant(value, empty, localDateTime)
}
