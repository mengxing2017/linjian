export type {
  ServiceEntity,
  EntityInputs,
  EntityRecord,
  TargetAction,
  TargetInput,
  ShortcutInput,
  ShortcutIconName,
  EffectiveService,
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
export type { HomePopupConfiguration, HomePopupRecord, HomePopupPreview, HomePopupStyle, HomePopupStatistics } from '@linjian/api-contract/operations'
export type { HomeEntryAction, HomeEntryCarousel, HomeEntryConfig, HomeEntryDisplay, HomeEntryDisplayStatus, HomeEntryIcon, HomeEntryInput, HomeEntryManagement } from '@linjian/api-contract/operations'
export type { IconTone, IconVisual } from '@linjian/api-contract/operations'

export type { BannerAction } from '@linjian/api-contract/operations'
export { HOME_BANNER_RATIO, HOME_BANNER_HINT, homeBannerWarnings } from '@linjian/api-contract/operations'
export { hotRankingApi } from './client'
export type { HotRankingSettings, HotRankingRecommendation, HotRankingRecommendationInput, HotRankingStatus, HotRankingPeriod, HotRankingPreview, HotRankingCandidate } from '@linjian/api-contract/community'
