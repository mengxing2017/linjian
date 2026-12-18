import type { CommentReportReason } from '../../../../features/community/api'

export const reportReasons: { value: CommentReportReason; label: string }[] = [
  { value: 'spam', label: '垃圾信息或广告' }, { value: 'harassment', label: '辱骂或骚扰' },
  { value: 'privacy', label: '侵犯隐私' }, { value: 'other', label: '其他' },
]
const length = (value: string) => Array.from(value).length
export function reportReason(value: string | undefined) { return reportReasons.find(item => item.value === value) }
export function postDescriptionLimit(value: string | undefined) {
  const reason = reportReason(value)
  return reason ? 500 - length(`举报原因：${reason.label}\n补充说明：`) : 0
}
export function postReportContent(value: string, description: string) {
  const reason = reportReason(value)
  if (!reason) return ''
  const text = description.trim()
  return `举报原因：${reason.label}${text ? `\n补充说明：${text}` : ''}`
}
