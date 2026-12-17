export type {
  Post,
  CommunityPost,
  PostSummary,
  PostInteractionState,
  CreatePostInput,
  UpdatePostInput,
  Comment,
  CommentReportReason,
  CommentThread,
  CommentContext,
  Reaction,
  Follow,
  Notification,
  NotificationKind,
  NotificationFilter,
  NotificationSummary,
  AccountNotification,
  AccountNotificationSummary,
  SchoolChangeResult,
  FeedFilter,
  HotPostSummary,
  HotPostsMeta,
  HotPostsResult,
  HotRankingPeriod,
  HotRankingRequest,
} from '@linjian/api-contract/community'
export type { Cancellation } from '../../identity/api'
export type { HomeMenu, HomeMenuTag } from '@linjian/api-contract/home-menu'
export { communityApi, homeMenuApi, accountNotificationsApi } from './client'
export { isPersonallyHidden, foldedPost, foldedComment } from '@linjian/api-contract/community'
export type { PersonallyHiddenPost, PersonallyHiddenComment, PostListItem, PostSummaryItem, CommentListItem } from '@linjian/api-contract/community'

export { normalizePostContent, postFieldError } from '@linjian/api-contract/community'
export { normalizePostSearch } from '@linjian/api-contract/community'

export { isContentHidden } from '@linjian/api-contract/community'
export type { ContentPreference, ContentHiddenError } from '@linjian/api-contract/community'
export type { UserProfile, UserProfileStats, UserRelation, UserProfileComment, LikesVisibility } from '@linjian/api-contract/community'
