import { displayApiOrigin } from '../../../../app/api-origin'
import { createDisplaySnapshots } from '../../../../shared/display-snapshots'

export type SchoolChoice = { id: string; name: string }
type DirectoryDisplay = { items: SchoolChoice[]; more: boolean }
const valid = (value: unknown): value is DirectoryDisplay => {
  const item = value as Partial<DirectoryDisplay> | undefined
  return typeof item?.more === 'boolean' && Array.isArray(item.items)
    && item.items.every(school => school && typeof school.id === 'string' && typeof school.name === 'string')
}
const maxAge = 24 * 60 * 60_000
const defaultPage = createDisplaySnapshots('linjian:miniapp:school-directory-default:v1', maxAge, valid)
const searches = createDisplaySnapshots('linjian:miniapp:school-directory-search:v1', maxAge, valid, 4)
export function schoolDirectoryDisplay(account: string, school: string, query: string) {
  const origin = displayApiOrigin()
  const key = origin && account ? JSON.stringify([origin, account, school, query, 1]) : ''
  const store = query ? searches : defaultPage
  return {
    read: () => key ? store.read(key) : undefined,
    write: (items: SchoolChoice[], more: boolean) => store.write(key, { items: items.map(({ id, name }) => ({ id, name })), more }),
    clear: () => { if (key) store.clear(key) },
  }
}
