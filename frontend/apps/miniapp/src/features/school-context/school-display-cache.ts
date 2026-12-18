import { shallowRef } from 'vue'
import { displayApiOrigin } from '../../app/api-origin'
import { createDisplaySnapshots } from '../../shared/display-snapshots'
import type { School } from './api'

const fields = ['name', 'short_name', 'province', 'city', 'area', 'theme_primary', 'theme_secondary', 'theme_text_color'] as const
type Display = Pick<School, typeof fields[number] | 'revision'> & { logo: boolean; header: boolean }
const maxAge = 7 * 24 * 60 * 60_000
const snapshots = createDisplaySnapshots('linjian:miniapp:school-display:v1', maxAge, (value): value is Display => {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return fields.every(field => typeof item[field] === 'string') && Number.isSafeInteger(item.revision)
    && typeof item.logo === 'boolean' && typeof item.header === 'boolean'
})
export const schoolDisplay = shallowRef<Display>()
let active = '', savedAt = 0
function key(account: string, school: string) {
  const origin = displayApiOrigin()
  return origin && account && school ? JSON.stringify([origin, account, school]) : ''
}
export function restoreSchoolDisplay(account: string, school: string) {
  const next = key(account, school)
  if (active && next !== active) snapshots.clear(active)
  if (!next || next !== active || !schoolDisplay.value || Date.now() < savedAt || Date.now() - savedAt >= maxAge) {
    const cached = next ? snapshots.read(next) : undefined
    schoolDisplay.value = cached?.value
    savedAt = cached?.savedAt ?? 0
  }
  active = next
}
export function visibleSchoolDisplay(account = '', school = '') {
  const value = schoolDisplay.value, match = key(account, school)
  const age = Date.now() - savedAt
  return match && active === match && age >= 0 && age < maxAge ? value : undefined
}
export function saveSchoolDisplay(account: string, school: School) {
  const { name, short_name, province, city, area, theme_primary, theme_secondary, theme_text_color, revision } = school
  const value = { name, short_name, province, city, area, theme_primary, theme_secondary, theme_text_color, revision, logo: !!school.logo_url, header: !!school.header_bg_image_url }
  active = key(account, school.id)
  savedAt = Date.now()
  schoolDisplay.value = value
  snapshots.write(active, value)
}
export function clearSchoolDisplay() { if (active) snapshots.clear(active); active = ''; savedAt = 0; schoolDisplay.value = undefined }
