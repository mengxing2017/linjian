/** Shared JSON:API transport, resource decoding and error handling. */
export interface ApiFailure {
  errors: Array<{
    status?: string;
    code?: string;
    title?: string;
    detail?: string;
    meta?: Record<string, unknown>;
  }>;
}

export function failureDetails(value: unknown): {
  code: string;
  message: string;
  meta?: Record<string, unknown>;
} {
  if (
    typeof value === "object" &&
    value !== null &&
    "errors" in value &&
    Array.isArray(value.errors)
  ) {
    const error: unknown = value.errors[0];
    if (typeof error === "object" && error !== null) {
      return {
        meta:
          "meta" in error &&
          typeof error.meta === "object" &&
          error.meta !== null
            ? (error.meta as Record<string, unknown>)
            : undefined,
        code:
          "code" in error && typeof error.code === "string"
            ? error.code
            : "http_error",
        message:
          "detail" in error && typeof error.detail === "string"
            ? error.detail
            : "title" in error && typeof error.title === "string"
              ? error.title
              : "服务暂时不可用",
      };
    }
  }
  return { code: "http_error", message: "服务暂时不可用" };
}

export class ApiError extends Error {
  declare cause?: unknown;

  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly meta?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ResourceObject {
  type: string;
  id: string;
  attributes: Record<string, unknown>;
}
export interface PageMeta {
  number: number;
  size: number;
  has_more: boolean;
}
export interface Collection<T> {
  items: T[];
  page?: PageMeta;
}
export interface ResourceDocument {
  data: ResourceObject | ResourceObject[] | null;
  meta?: { page?: PageMeta; [key: string]: unknown };
}
export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function invalidDocument(): never {
  throw new ApiError(
    200,
    "invalid_document",
    "服务返回了不合法的 JSON:API 文档",
  );
}
export function decodeResource(value: unknown): Record<string, unknown> {
  if (
    !object(value) ||
    typeof value.type !== "string" ||
    !value.type ||
    typeof value.id !== "string" ||
    !value.id ||
    !object(value.attributes) ||
    "id" in value.attributes ||
    "type" in value.attributes
  )
    return invalidDocument();
  return { ...value.attributes, id: value.id };
}
/** Explicit aliases for action routes whose target resource differs from the URL leaf. */
export function resourceType(path: string): string {
  const directPath = path.split('?')[0]
  if (directPath === '/api/v1/platform-admins' || /^\/api\/v1\/platform-admins\/[^/]+\/status$/.test(directPath)) return 'accounts'
  if (/^\/api\/v1\/schools\/[^/]+\/home-entry-config(?:\/preview)?$/.test(directPath)) return directPath.endsWith('/preview') ? 'home-entry-preview' : 'home-entry-config'
  if (/^\/api\/v1\/schools\/[^/]+\/home-entry-config\/(?:items(?:\/[^/]+(?:\/status)?)?|order|carousel)$/.test(directPath)) return 'home-entry-change'
  if (/^\/api\/v1\/schools\/[^/]+\/home-entries\/[^/]+\/resolve$/.test(directPath)) return 'home-entry-resolve'
  if (directPath === '/api/v1/service-icons') return 'service-icons'
  if (/^\/api\/v1\/(miniapp|platform)\/(official-)?direct-message-conversations/.test(directPath)) {
    if (directPath.endsWith('/messages')) return 'direct-messages'
    if (directPath.endsWith('/read')) return 'direct-message-read-cursors'
    if (directPath.endsWith('/preferences')) return 'direct-message-preferences'
    return directPath.includes('/platform/') ? 'official-direct-message-contacts' : 'direct-message-conversations'
  }
  if (/^\/api\/v1\/platform\/official-direct-message-agents\//.test(directPath)) return 'official-direct-message-agents'
  if (directPath === '/api/v1/platform/direct-message-settings') return 'direct-message-settings'
  if (directPath.startsWith('/api/v1/platform/direct-message-moderators/')) return 'direct-message-moderators'
  if (/^\/api\/v1\/(platform|schools\/[^/]+)\/direct-message-moderation\/conversations\/[^/]+\/view$/.test(directPath)) return 'direct-message-moderation-views'
  if (/^\/api\/v1\/miniapp\/direct-message-reports$/.test(directPath)) return 'direct-message-reports'
  if (/^\/api\/v1\/platform\/direct-message-reports\//.test(directPath)) return 'direct-message-report-resolutions'
  if (/^\/api\/v1\/platform\/resource-artwork\/[^/]+\/contact-qr-validation$/.test(path.split('?')[0])) return 'resource-artwork'
  if (path === '/api/v1/auth/admin-login-captchas') return 'admin-login-captchas'
  if (path === '/api/v1/auth/miniapp/cancellation-challenges') return 'cancellation-challenges'
  if (path === '/api/v1/auth/miniapp/account-cancellations/status') return 'account-cancellation-status'
  if (path === '/api/v1/auth/miniapp/account-cancellations') return 'account-cancellations'
  if (path.startsWith('/api/v1/miniapp-registration-blocks')) return 'miniapp-registration-blocks'
  if (['/api/v1/school-recommendations', '/api/v1/onboarding/school-recommendations'].includes(path.split('?')[0])) return 'school-recommendation-queries';
  if (path.startsWith('/api/v1/auth/miniapp/onboarding')) return 'onboarding'
  if (path.startsWith('/api/v1/platform/legal-documents/')) return path.endsWith('/clear') ? 'legal-document-clears' : 'legal-documents'
  const advertisementPath = path.split('?')[0]
  if (/^\/api\/v1\/(?:schools\/[^/]+\/message-advertisements|platform\/message-advertisement(?:s|-revisions))(?:\/|$)/.test(advertisementPath)) {
    const action = advertisementPath.split('/').pop()
    if (action === 'draft') return 'school-message-advertisement-drafts'
    if (action === 'submissions') return 'school-message-advertisement-submissions'
    if (action === 'withdrawals') return 'school-message-advertisement-withdrawals'
    if (action === 'decisions') return 'school-message-advertisement-decisions'
    if (action === 'removals') return 'school-message-advertisement-removals'
    return 'school-message-advertisements'
  }
  const changePath = path.split('?')[0]
  if (/^\/api\/v1\/(?:miniapp|platform)\/school-change-requests(?:\/|$)/.test(changePath)) {
    if (changePath.endsWith('/cancel')) return 'miniapp-school-change-cancellations'
    if (changePath.endsWith('/approve')) return 'miniapp-school-change-approvals'
    if (changePath.endsWith('/reject')) return 'miniapp-school-change-rejections'
    return 'miniapp-school-change-requests'
  }
  if (/^\/api\/v1\/(?:miniapp|platform)\/verification-applications(?:\/|$)/.test(changePath)) {
    if (changePath.endsWith('/decisions')) return 'verification-decisions'
    if (changePath.endsWith('/withdrawals')) return 'verification-withdrawals'
    return 'verification-applications'
  }
  if (/^\/api\/v1\/schools\/[^/]+\/verification-applications\/[^/]+\/decisions$/.test(changePath)) return 'verification-decisions'
  if (/^\/api\/v1\/platform\/verification-qualifications\/[^/]+\/revocations$/.test(changePath)) return 'verification-revocations'
  const parts = path.split("?")[0].split("/").filter(Boolean);
  if (parts[2] === 'schools' && ['posts', 'comments'].includes(parts[4]) && parts[6] === 'content-preference') return 'content-preferences';
  if (parts[1] === 'v2' && parts[2] === 'source-connections') return 'source-connections';
  if (parts[1] === 'v2' && parts[2] === 'schools' && parts[4] === 'source-bindings') return 'source-bindings';
  if (parts[0] !== "api" || parts[1] !== "v1")
    throw new Error("Unknown resource path");
  if(parts[2]==='platform' && parts[3]==='site-settings')return 'site-settings';
  if(parts[2]==='platform' && parts[3]==='site-logo-preparations')return 'site-logo-preparations';
  if(parts[2]==='platform' && parts[3]==='miniapp-registration-settings')return 'miniapp-registration-settings';
  if(parts[2]==='schools' && parts[4]==='source-outbox' && parts[6]==='terminations')return 'source-event-terminations';
  if(parts[2]==='schools' && parts[4]==='members' && parts[6]==='recommendation-capability')return 'post-recommendation-capabilities';
  if(parts[2]==='schools' && parts[4]==='members' && parts[6]==='authorization')return 'school-member-authorizations';
  if(parts[2]==='schools' && parts[4]==='members' && parts[6]==='authorization-actions')return 'school-member-authorization-actions';
  if(parts[2]==='schools' && parts[4]==='posts' && parts[6]==='audience')return 'post-audience-settings';
  if(parts[2]==='schools' && parts[4]==='community-users') {
    if(parts[6]==='preferences')return 'community-profile-preferences';
    if(parts[6]==='posts' || parts[6]==='liked-posts')return 'post-summaries';
    if(parts[6]==='comments')return 'community-user-comments';
    if(parts[6]==='following' || parts[6]==='followers')return 'community-user-relations';
    return 'community-user-profiles';
  }
  if(parts[2]==='schools' && parts[4]==='post-management' && parts[6]==='recommendations')return 'post-recommendations';
  if(parts[2]==='schools' && parts[4]==='hot-ranking') {
    if(parts[5]==='settings')return 'hot-ranking-settings';
    if(parts[5]==='recommendations')return 'hot-ranking-recommendations';
    if(parts[5]==='preview')return 'hot-ranking-previews';
  }
  if(parts[2]==='schools' && parts[4]==='source-outbox' && parts[6]==='preparation-retries')return 'source-preparation-retries';
  if(parts[2]==='schools' && parts[4]==='source-outbox' && parts[6]==='replays')return 'source-outbox-replays';
  if(parts[2]==='schools' && (parts[4]==='post-reviews' || (parts[4]==='posts' && parts[6]==='review')))return 'post-reviews';
  if(parts[2]==='schools' && parts[4]==='post-management')return parts[5]==='order-changes'?'post-order-changes':'post-management';
  if(parts[2]==='schools' && parts[4]==='post-seed-batches')return parts[6]==='items'?'post-seed-items':'post-seed-batches';
  if(parts[2]==='schools' && parts[4]==='post-seed-authors')return 'post-seed-authors';
  if(parts[2]==='schools' && parts[4]==='post-seed-avatars')return 'post-seed-avatars';
  if(parts[2]==='schools' && parts[4]==='post-imports')return 'post-imports';
  if(parts[2]==='schools' && parts[4]==='emoji-previews')return 'emoji-previews';
  if (parts[2] === 'schools' && parts[4] === 'home-menu-tags' && parts[5] === 'order') return 'home-menu-order';
  const kind=parts[2]==='platform'?parts[3]:parts[2]==='schools'?parts[4]:undefined;
  if(kind==='home-shortcuts' && parts[5]==='post-options')return 'home-shortcut-post-options';
  if(kind==='operation-services')return 'operation-services';
  if(kind==='home-popup-preview')return 'home-popup-previews';
  if(kind==='home-popups' && parts[parts.length - 1]==='statistics')return 'home-popup-statistics';
  if(kind==='home-popups' || kind==='home-popup-events')return kind;
  if(kind==='operation-service-tags')return 'operation-service-tags';
  if(kind && ['group-qrcodes','home-banners','customer-config','feedback','home-shortcuts','operation-events','operation-action-events','operation-reports'].includes(kind))return kind;
  if(kind==='blocked-words')return 'blocked-words';
  if(kind==='blocked-word-imports')return 'blocked-word-imports';
  if(kind && ['source-outbox','home-menu-tags','home-menu-settings','home-menu-imports'].includes(kind))return kind;
  if(parts[2]==='miniapp') {
    if(parts[3]==='activity-events') return 'miniapp-activity-events';
    if(parts[3]==='profile' && ['phone-binding','phone-bindings'].includes(parts[4])) return 'miniapp-phone-bindings';
    if(parts[3]==='profile') return 'miniapp-profiles';
    if(parts[3]==='avatar-assets') return 'miniapp-avatar-assets';
  }
  const userKind=parts[2]==='platform'?parts[3]:parts[2]==='schools'?parts[4]:undefined;
  if(userKind==='miniapp-users') {
    const action=parts[2]==='platform'?parts[5]:parts[6];
    if((parts[2]==='platform'?parts[4]:parts[5])==='searches')return 'miniapp-user-searches';
    if(action==='status')return 'miniapp-user-statuses';
    if(action==='mobile')return 'miniapp-user-mobiles';
    if(action==='school')return 'miniapp-user-schools';
    return 'miniapp-users';
  }
  if (parts[2] === "auth") return "sessions";

  if (parts[2] === "profile" || parts[2] === "accounts") return "accounts";
  if (parts[2] === "schools") {
    const kind = parts[4] ?? "schools";
    if (kind === "members") return "school-management-members";
    if (kind === "posts" && parts[6] === "comments") return "comments";
    if (kind === 'comments' && parts[6] === 'reports') return 'cases';
    if (kind === 'cases' && parts[6] === 'dispositions') return 'case-dispositions';
    if (
      [
        "schools",
        "posts",
        "comments",
        "cases",
      ].includes(kind)
    )
      return kind;
  }
  throw new Error("Unknown write resource path");
}
export function writeDocument(path: string, body: unknown) {
  if (!object(body)) throw new Error("Resource attributes must be an object");
  const { id, ...attributes } = body;
  if (
    "type" in attributes ||
    (id !== undefined && (typeof id !== "string" || !id))
  )
    throw new Error("Invalid resource identity");
  return {
    data: {
      type: resourceType(path),
      ...(id === undefined ? {} : { id }),
      attributes,
    },
  };
}

export function decodeData<T>(document: ResourceDocument): T {
  return (
    Array.isArray(document.data)
      ? document.data.map(decodeResource)
      : document.data === null
        ? null
        : decodeResource(document.data)
  ) as T;
}
