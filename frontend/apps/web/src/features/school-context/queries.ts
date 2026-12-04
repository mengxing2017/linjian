import { useQuery } from '@tanstack/react-query'
import { schoolsApi } from './api'
/** Browser school queries live outside the administration workspace. */
export function useSchools() {
  return useQuery({ queryKey: ['schools'], queryFn: schoolsApi.schools })
}
export function useSchoolDirectory(search: string, page: number, accountId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['linjian', 'school-directory', accountId, search, page],
    queryFn: ({ signal }) => schoolsApi.directory({ search, page }, signal),
    enabled,
  })
}
