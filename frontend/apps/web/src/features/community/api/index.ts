export * from '@linjian/api-contract/business'


export { normalizePostContent, postFieldError } from '@linjian/api-contract/community'

export { postImageAssetIds } from '@linjian/api-contract/community'
export type { Comment, CommentThread, CommentContext } from './contract'
export { communityApi } from './client'

export { isContentHidden, isPostAdminHidden, ContentHiddenError } from '@linjian/api-contract/community'
export type { ContentPreference } from '@linjian/api-contract/community'
export { isPersonallyHidden, foldedPost } from '@linjian/api-contract/community'
export type { PersonallyHiddenPost, PersonallyHiddenComment, PostListItem, CommentListItem } from '@linjian/api-contract/community'
