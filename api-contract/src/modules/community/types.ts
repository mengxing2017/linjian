import type { EmojiSegment } from './emoji'
import type { PostImage } from '../media/types'
import type { CommentReportReason, Post, Row } from '../business/types'
export type { CommentReportReason, Post, Row } from '../business/types'
export type CommunityPost = Post & {
  state?: 'available'
  is_top: boolean
  like_count: number
  comment_count: number
  author_name: string
}
export interface PostSummary extends Pick<CommunityPost,
  'id' | 'school_id' | 'author_id' | 'author_name' | 'author_avatar_url' | 'author_avatar_version' | 'account_state' | 'verification_badges' | 'title' | 'display_label' |
  'audience' | 'tags' | 'audit_status' | 'visibility' | 'is_top' | 'revision' | 'display_published_at' |
  'published_at_text' | 'like_count' | 'comment_count'> {
  excerpt: string
  state?: 'available'
  excerpt_segments?: EmojiSegment[]
  cover: string | null
  image_previews: PostImage[]
  image_count: number
  liked: boolean
  can_interact: boolean
  can_share: boolean
  phone_verification_required?: boolean
}
export interface PostInteractionState {
  audience?: Post['audience']
  id: string
  school_id: string
  audit_status: Post['audit_status']
  visibility: Post['visibility']
  like_count: number
  comment_count: number
  liked: boolean
  collected: boolean
  author_followed: boolean
  can_interact: boolean
  can_share: boolean
  phone_verification_required?: boolean
}
export type { CreatePostInput, UpdatePostInput } from './post-content'
export type CommentReplyContext =
  | { state: 'available'; id: string; author_id: string | null; author_name: string; excerpt: string; excerpt_segments?: EmojiSegment[]; account_state?: 'cancelled' }
  | { state: 'unavailable' }
  | { state: 'personally_hidden'; id: string }
export interface CommentReportInput { reason_category: CommentReportReason; description?: string }
export interface CommentReportReceipt { id: string; state: 'open' }

export interface CommentLikeState {
  id: string
  school_id: string
  post_id: string
  liked: boolean
  like_count: number
}
export type Comment = Row & {
  account_state?: 'cancelled'
  state?: 'available'
  school_id: string
  post_id: string
  visibility: 'visible' | 'hidden'
  deleted: boolean
  created_at: string
  audit_status: 'pending' | 'approved' | 'rejected'
  author_id: string | null
  author_name: string
  author_avatar_url?: string | null
  author_avatar_version?: string | null
  verification_badges?: ('student' | 'merchant')[]
  content: string
  revision: number
  parent_id: string | null
  root_id?: string
  reply_context?: CommentReplyContext | null
  liked?: boolean
  like_count?: number
  can_like?: boolean
}
export interface PersonallyHiddenPost {
  id: string
  school_id: string
  state: 'personally_hidden'
  target_type: 'post'
  target_id: string
  author_id: string
  author_name: string
  author_avatar_url?: string | null
  author_avatar_version?: string | null
}
export interface PersonallyHiddenComment extends Omit<PersonallyHiddenPost, 'target_type' | 'author_id'> {
  target_type: 'comment'
  author_id: string | null
  account_state?: 'cancelled'
  post_id: string
  parent_id: string | null
  root_id: string
}
export type PostListItem = CommunityPost | PersonallyHiddenPost
export type PostSummaryItem = PostSummary | PersonallyHiddenPost
export type CommentListItem = Comment | PersonallyHiddenComment
export interface CommentThread {
  id: string
  school_id: string
  post_id: string
  root: CommentListItem | null
  root_state?: 'available' | 'personally_hidden' | 'unavailable'
  /** Includes the reader's own pending replies, unlike the public reply count. */
  has_more_replies?: boolean
  reply_count: number
  replies: CommentListItem[]
}
export interface CommentContext extends CommentThread {
  root_id: string
  target_id: string
  page: { number: number; size: number; has_more: boolean }
}
export interface Reaction extends Row {
  post_id: string
  kind: 'like' | 'collect'
}
export interface Follow {
  id: string
  display_name: string
}
export type NotificationKind = 'comment' | 'like' | 'follow' | 'moderation'
export interface NotificationFilter {
  kind?: NotificationKind
  category?: 'system'
}
export type Notification = Row & {
  payload?: SchoolChangeResult | VerificationResult | null
  follow_actor?: { id: string; nickname: string } | null
  kind: string
  object_id: string | null
  target_post_id: string | null
  target_comment_id: string | null
  created_at: string
  read_at: string | null
}
export interface FeedFilter {
  page?: number
  pageSize?: number
  search?: string
  mine?: boolean
  kind?: 'collect' | 'following'
  tag?: string
}

export type SchoolChangeResult = {
  version: 1
  request_id: string
  status: 'approved' | 'rejected' | 'invalidated'
  reason_code: string
  to_school_id: string
  to_school_name: string
  closed_at: string
}

export type VerificationResult = {
  version: 1
  request_id: string
  status: 'approved' | 'rejected'
  verification_kind: 'student' | 'merchant'
  closed_at: string
}
