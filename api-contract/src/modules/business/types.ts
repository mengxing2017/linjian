import type { PostImage } from '../media/types'
export type Json = string | number | boolean | null | Json[] | {
    [key: string]: Json;
};
export interface Row {
    id: string;
    [key: string]: Json;
}
export interface Grant {
    school_id: string;
    role: 'member' | 'operator' | 'admin';
}
export interface User {
    id: string;
    username: string;
    display_name: string;
    platform_admin: boolean;
    bound_school_id: string | null;
    grants: Grant[];
}
export interface Session {
    user: User;
    csrf: string;
}
export type AuditMode = 'manual' | 'auto';
export type DecisionSource = 'human' | 'automatic';
export interface School extends Row {
    name: string;
    status: 'normal' | 'hidden';
    short_name: string; province: string; city: string; area: string;
    latitude: number; longitude: number;
    logo_asset_id: string | null; header_bg_asset_id: string | null;
    logo_url: string | null; header_bg_image_url: string | null;
    theme_primary: string; theme_secondary: string; theme_text_color: string;
    revision: number;
    config: { [key: string]: Json } & { post_audit_mode?: AuditMode; comment_audit_mode?: AuditMode };
}
export type Post = Row & {
    account_state?: 'cancelled';
    admin_author_only?: boolean;
    audience?: 'public' | 'author_only';
    author_avatar_url?: string | null;
    author_avatar_version?: string | null;
    verification_badges?: ('student' | 'merchant')[];
    display_published_at: string;
    published_at_text: string;
    school_id: string;
    author_id: string | null;
    title: string;
    display_label: string;
    content: string;
    images: string[];
    image_asset_ids: string[];
    image_items: PostImage[];
    tags: string[];
    audit_status: 'pending' | 'approved' | 'rejected';
    visibility: 'visible' | 'hidden' | 'offline' | 'deleted';
    revision: number;
}
export type CommentVisibility = 'visible' | 'hidden';
export interface SetCommentVisibility { revision: number; visibility: CommentVisibility; reason?: string }
export interface Comment extends Row {
    school_id: string; post_id: string; author_id: string | null; parent_id: string | null;
    content: string; audit_status: 'pending' | 'approved' | 'rejected';
    visibility: CommentVisibility; deleted: boolean; revision: number; created_at: string;
}
export type CommentDispositionEvent = {
  id: string
  actor_id: string | null
  action: 'comment.visibility' | 'comment.delete'
  created_at: string
  detail: { from?: CommentVisibility; to?: CommentVisibility; reason?: string | null; case_id?: string | null }
}
export type ManagedComment = Row & {
  school_id: string
  post_id: string
  audit_status: Comment['audit_status']
  visibility: CommentVisibility
  deleted: boolean
  revision: number
  content?: string
  report_count?: number | null
  disposition_history?: CommentDispositionEvent[] | null
}
export type Resource = 'source-outbox' | 'posts' | 'comments' | 'cases' | 'audit' | 'members' | 'follows' | 'notifications' | 'reactions';

export type PostReview = Row & {
  audience?: 'public' | 'author_only';
  school_id: string; school_name: string; author_id: string | null; author_nickname: string;
  title: string; display_label: string; content: string; images: string[]; tags: string[]; created_at: string;
  audit_status: 'pending' | 'approved' | 'rejected'; visibility: 'visible' | 'hidden' | 'offline' | 'deleted';
  is_top: boolean; revision: number; content_revision: number; review_digest: string;
  decision_source: DecisionSource | null; decided_at: string | null; moderator_id: string | null;
}

export type CaseState = 'open' | 'resolved' | 'dismissed'
export type CaseKind = 'report' | 'feedback'
export type CommentReportReason = 'spam' | 'harassment' | 'privacy' | 'other'
export type CaseRecord = Row & {
  school_id: string
  account_id: string
  kind: CaseKind
  post_id: string | null
  comment_id?: string
  reason_category?: CommentReportReason
  content: string
  contact: string
  images: string[]
  state: CaseState
  resolution: string
  revision: number
  created_at: string
}
export type CaseManagementView = CaseRecord & {
  title: string
  post_display_label: string | null
  reporter_name: string
  school_name: string
  handled_at: string | null
  handled_by: string | null
  target_type?: 'post' | 'comment' | 'feedback'
  comment_evidence?: { comment_id: string; post_id: string; root_id: string; content: string; revision: number; captured_at: string }
  comment_current?: Pick<Comment, 'id' | 'visibility' | 'audit_status' | 'deleted' | 'revision'> & { root_id: string }
}
export interface ResolveCaseInput {
  revision: number
  state: Exclude<CaseState, 'open'>
  resolution: string
  comment_action?: 'hide' | 'delete'
  comment_revision?: number
}
