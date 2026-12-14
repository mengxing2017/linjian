export type {
  ServiceEntity,
  EntityInputs,
  EntityRecord,
  TargetAction,
  TargetInput,
  TargetVersion,
  ShortcutInput,
  ShortcutIconName,
  EffectiveService,
  SchoolServiceVisibility,
  OperationReport,
  ServiceCatalog,
  ServiceTag,
  ServiceTagInput,
} from '@linjian/api-contract/operations'
export type {
  OperationResource,
  OperationInput,
  CustomerConfig,
  CustomerInput,
  Feedback,
  Filters,
  Module,
} from '@linjian/api-contract/operations'
export { ApiError, product, workspace } from '@linjian/api-contract/business'
export type { ImageRef } from '@linjian/api-contract/business'
export { serviceApi, operationsApi } from './client'
export type { HomeEntryAction, HomeEntryConfig, HomeEntryDisplay, HomeEntryIcon, HomeEntryInput } from '@linjian/api-contract/operations'
export type { IconTone, IconVisual } from '@linjian/api-contract/operations'

export type { BannerAction } from '@linjian/api-contract/operations'
export { HOME_BANNER_RATIO, HOME_BANNER_HINT, homeBannerWarnings } from '@linjian/api-contract/operations'
