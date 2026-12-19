export type { School } from '../business/types'
export { createSchoolsClient } from './client'
export { schoolPath } from './path'
export { createSchoolPermissionsClient } from './permissions'
export type {
  AuthorizationAction,
  AuthorizationInput,
  ManagementMember,
  MemberFilters,
  MemberPermissions,
  PermissionCatalog,
  PermissionTree,
  PermissionDefinition,
  PermissionEffect,
  PermissionOverride,
  RecommendationPermission,
} from './permissions'
export type { SchoolDisplay, SchoolFilters, SchoolInput } from './types'
export type { SchoolCreateInput, SchoolUpdateInput, SchoolRecommendationInput, OnboardingSchoolRecommendationInput, SchoolRecommendation } from './types'
