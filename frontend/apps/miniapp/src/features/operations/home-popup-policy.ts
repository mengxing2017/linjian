import type { HomePopupCandidate } from './api'
import { popupKey, shanghaiDay } from './policy'

export function popupHistoryKey(user: string, school: string, popup: HomePopupCandidate) {
  return `linjian:miniapp:home-popup:${user}:${school}:${popup.id}:${popup.reminder}`
}

export function popupAutomaticKey(user: string, school: string) {
  return `linjian:miniapp:home-popup:auto:${user}:${school}`
}

export function readPopupHistory(user: string, school: string, popup: HomePopupCandidate, read: (key: string) => unknown) {
  return Number(read(popupHistoryKey(user, school, popup))) ||
    (popup.reminder === 1 && popup.style === 'qrcode' ? Number(read(popupKey(user, school, popup.id))) : 0) || 0
}

export function isPopupCurrent(popup: HomePopupCandidate, now: number) {
  return (!popup.starts_at || Date.parse(popup.starts_at) <= now) && (!popup.ends_at || now < Date.parse(popup.ends_at))
}

function priority(left: HomePopupCandidate, right: HomePopupCandidate) {
  return Number(left.school_id === null) - Number(right.school_id === null) || right.priority - left.priority || right.sort_order - left.sort_order
}

export function sortHomePopups(rows: HomePopupCandidate[]) {
  return [...rows].sort((left, right) => priority(left, right) || left.id.localeCompare(right.id))
}

export function automaticHomePopups(rows: HomePopupCandidate[], now: number, lastAutomatic: number, history: (popup: HomePopupCandidate) => number) {
  if (lastAutomatic && shanghaiDay(lastAutomatic) === shanghaiDay(now)) return []
  return rows.filter(popup => {
    if (!isPopupCurrent(popup, now) || popup.strategy === 'manual') return false
    const last = history(popup)
    if (!last || popup.strategy === 'always') return true
    if (popup.strategy === 'daily') return shanghaiDay(last) !== shanghaiDay(now)
    if (popup.strategy === 'interval') return now - last >= popup.interval_days * 86400000
    return false
  }).sort((left, right) => priority(left, right) || history(left) - history(right) || left.id.localeCompare(right.id))
}
