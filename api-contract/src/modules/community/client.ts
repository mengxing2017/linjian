import type { Cancellation, Client } from '../../http/client'
import { invalidDocument } from '../../http/protocol'
import { schoolPath } from '../schools/path'
import { hotPostsLimit, readHotPosts, type HotPostsQuery, type HotRankingRequest } from './hot-posts'
import { pageQuery } from './query'
import type {
  Comment,
  CommentReportInput,
  CommentReportReceipt,
  FeedFilter,
  Follow,
  Notification,
  NotificationFilter,
  Post,
  CreatePostInput,
  UpdatePostInput,
  PostInteractionState,
  Reaction,
  Row,
} from './types'
import { readInteractionState, readPost, readPostListItem, readPostSummaryItem, readNotification } from './validation'
import { normalizePostContent } from './post-content'
import { normalizePostSearch } from './post-search'
import { readNotificationSummary } from './notification-summary'
import { readCommentContext, readCommentReply, readCommentThread, readCommentListItem, readCommentLikeState } from './comment-threads'
import { checkPersonallyHidden, createContentPreferencesClient } from './content-preferences'
import { createAuthorAvatarClient } from './author-avatar'
import { createEmojiClient } from './emoji'
import { createUserProfilesClient } from './user-profiles'
export function createCommunityClient(client: Client) {
  const scope = (s: string, p: string) => `${schoolPath(s)}/${p}`
  const part = encodeURIComponent
  return {
    ...createUserProfilesClient(client),
    emoji: createEmojiClient(client),
    ...createAuthorAvatarClient(client),
    ...createContentPreferencesClient(client),
    async postSummaries(school: string, filter: FeedFilter = {}, signal?: Cancellation) {
      const query = `${pageQuery(filter.page, filter.pageSize ?? 10)}&search=${part(normalizePostSearch(filter.search))}&mine=${!!filter.mine}${filter.kind ? `&kind=${filter.kind}` : ''}&tag=${part(filter.tag ?? '')}`
      const doc = await client.requestDocument(`${scope(school, 'post-summaries')}?${query}`, 'GET', undefined, signal)
      if (!Array.isArray(doc.data)) return invalidDocument()
      return { items: doc.data.map(resource => readPostSummaryItem(resource, school)), page: doc.meta?.page }
    },
    async hotPosts(school: string, query: HotPostsQuery = {}, signal?: Cancellation) {
      const limit = hotPostsLimit(query)
      const document = await client.requestDocument(
        `${scope(school, 'hot-posts')}?limit=${limit}`,
        'GET',
        undefined,
        signal,
      )
      return readHotPosts(document, school, limit)
    },
    async hotRanking(school: string, period: HotRankingRequest, signal?: Cancellation) {
      if (period !== 'default' && period !== 'week' && period !== 'month') throw new Error('无效的热榜周期')
      const document = await client.requestDocument(`${scope(school, 'hot-posts')}?period=${period}`, 'GET', undefined, signal)
      return readHotPosts(document, school, undefined, period)
    },
    async posts(s: string, filter: FeedFilter = {}, signal?: Cancellation) {
      const query = `${pageQuery(filter.page, filter.pageSize)}&search=${part(normalizePostSearch(filter.search))}&mine=${!!filter.mine}${filter.kind ? `&kind=${filter.kind}` : ''}&tag=${part(filter.tag ?? '')}`
      const doc = await client.requestDocument(
        scope(s, 'posts') + '?' + query,
        'GET',
        undefined,
        signal,
      )
      if (!Array.isArray(doc.data)) return invalidDocument()
      return { items: doc.data.map((resource) => readPostListItem(resource, s)), page: doc.meta?.page }
    },
    async post(s: string, id: string, signal?: Cancellation) {
      const doc = await client.requestDocument(
        scope(s, `posts/${part(id)}`),
        'GET',
        undefined,
        signal,
      )
      checkPersonallyHidden(doc.data, s, 'post', id)
      if (!doc.data || Array.isArray(doc.data)) return invalidDocument()
      return readPost(doc.data, s, id)
    },
    async interactionState(
      s: string,
      id: string,
      signal?: Cancellation,
    ): Promise<PostInteractionState> {
      const doc = await client.requestDocument(
        scope(s, `posts/${part(id)}/interaction-state`),
        'GET',
        undefined,
        signal,
      )
      checkPersonallyHidden(doc.data, s, 'post', id)
      return readInteractionState(doc.data, s, id)
    },
    create: (s: string, input: CreatePostInput) =>
      client.requestResource<Post>(
        scope(s, 'posts'),
        'POST',
        { ...input, ...normalizePostContent(input) },
      ),
    update: (s: string, id: string, input: UpdatePostInput) =>
      client.requestResource<Post>(
        scope(s, `posts/${part(id)}`),
        'PUT',
        { ...input, ...normalizePostContent(input) },
      ),
    setAudience: (s: string, id: string, input: { audience: 'public' | 'author_only'; revision: number }) =>
      client.requestResource<Post>(scope(s, `posts/${part(id)}/audience`), 'PATCH', { id, ...input }),
    remove: (s: string, post: Pick<Post, 'id' | 'revision'>) =>
      client.requestResource<null>(scope(s, `posts/${part(post.id)}`), 'DELETE', undefined, undefined, {
        'If-Match': `"${post.revision}"`,
      }),
    async comments(s: string, id: string, page = 1) {
      const result = await client.requestDocument(
        scope(s, `posts/${part(id)}/comments`) + `?${pageQuery(page)}`,
      )
      if (!Array.isArray(result.data)) return invalidDocument()
      return { items: result.data.map(item => readCommentListItem(item, s, id)), page: result.meta?.page }
    },
    async commentThreads(school: string, post: string, page = 1, signal?: Cancellation) {
      const document = await client.requestDocument(`${scope(school, `posts/${part(post)}/comment-threads`)}?${pageQuery(page, 30)}`, 'GET', undefined, signal)
      if (!Array.isArray(document.data)) return invalidDocument()
      const items = document.data.map(item => readCommentThread(item, school, post))
      if (new Set(items.map(item => item.id)).size !== items.length) return invalidDocument()
      return { items, page: document.meta?.page }
    },
    async commentReplies(school: string, root: string, page = 1, signal?: Cancellation) {
      const document = await client.requestDocument(`${scope(school, `comment-threads/${part(root)}/replies`)}?${pageQuery(page, 30)}`, 'GET', undefined, signal)
      if (!Array.isArray(document.data)) return invalidDocument()
      const items = document.data.map(item => readCommentReply(item, school, root))
      if (new Set(items.map(item => item.id)).size !== items.length || new Set(items.map(item => item.post_id)).size > 1) return invalidDocument()
      return { items, page: document.meta?.page }
    },
    async commentContext(school: string, post: string, target: string, signal?: Cancellation) {
      const document = await client.requestDocument(scope(school, `posts/${part(post)}/comments/${part(target)}/context`), 'GET', undefined, signal)
      checkPersonallyHidden(document.data, school, 'comment', target)
      // A hidden containing post takes precedence over comment context.
      checkPersonallyHidden(document.data, school, 'post', post)
      return readCommentContext(document.data, school, post, target)
    },
    comment: (s: string, id: string, content: string, parent_id?: string) =>
      client.requestResource<Comment>(scope(s, `posts/${part(id)}/comments`), 'POST', {
        content,
        parent_id,
      }),
    deleteComment: (s: string, comment: Pick<Comment, 'id' | 'revision'>) =>
      client.requestResource<null>(scope(s, `comments/${part(comment.id)}`), 'DELETE', {
        revision: comment.revision,
      }),
    async setCommentLike(school: string, post: string, comment: string, liked: boolean) {
      const document = await client.requestDocument(scope(school, `comments/${part(comment)}/reactions/like`), liked ? 'PUT' : 'DELETE')
      return readCommentLikeState(document.data, school, post, comment)
    },
    reactions: (s: string) => client.requestResource<Reaction[]>(scope(s, 'reactions')),
    react: (s: string, id: string, kind: 'like' | 'collect', active: boolean) =>
      client.requestResource<null>(
        scope(s, `posts/${part(id)}/reactions/${kind}`),
        active ? 'PUT' : 'DELETE',
      ),
    follows: (s: string, search = '') => client.requestResource<Follow[]>(scope(s, 'follows') + (search ? `?search=${part(normalizePostSearch(search))}` : '')),
    follow: (s: string, id: string, active: boolean) =>
      client.requestResource<null>(scope(s, `follows/${part(id)}`), active ? 'PUT' : 'DELETE'),
    async notifications(s: string, page = 1, filter: NotificationFilter = {}) {
      if (filter.category !== undefined) throw new Error('学校消息接口不支持聚合分类')
      if (filter.kind !== undefined && !['comment', 'like', 'follow', 'moderation'].includes(filter.kind)) throw new Error('消息分类无效')
      const result = await client.requestCollection<Notification>(scope(s, 'notifications') + `?${pageQuery(page)}${filter.kind === undefined ? '' : `&kind=${part(filter.kind)}`}`)
      return { ...result, items: result.items.map(readNotification) }
    },
    async notificationSummary(school: string, signal?: Cancellation) {
      return readNotificationSummary(await client.requestDocument(scope(school, 'notification-summary'), 'GET', undefined, signal), school)
    },
    read: (s: string, id: string) =>
      client.requestResource<null>(scope(s, `notifications/${part(id)}/read`), 'PUT'),
    reportComment: (school: string, id: string, input: CommentReportInput) =>
      client.requestResource<CommentReportReceipt>(scope(school, `comments/${part(id)}/reports`), 'POST', input),
    report: (s: string, post_id: string, content: string) =>
      client.requestResource<Row>(scope(s, 'cases'), 'POST', {
        kind: 'report',
        post_id,
        content,
      }),
  }
}
