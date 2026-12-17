import { requestBinary, requestCollection, requestResource } from '../../http/browser-client'
import { uploadKey } from '../media/upload-key'
import { createMediaClient } from '../media/client'
import { client } from '../../http/browser-client'
import { createSchoolsClient } from '../schools/client'
import type { SourceOutboxView } from '../source-access/types'
import { part, scope } from './paths'
import { postManagement } from './post-management'
import { siteSettings } from './site-settings'
import type {
  CaseManagementView,
  Comment,
  ManagedComment,
  Post,
  PostReview,
  ResolveCaseInput,
  Resource,
  Row,
  School,
  SetCommentVisibility,
} from './types'
const schoolClient = createSchoolsClient({ requestResource, requestCollection, requestBinary })
const uploadKeys = new WeakMap<Blob, string>()
const media = createMediaClient(client)
export const workspace = {
  postManagement,
  deletePost: (school: string, post: Pick<Post, 'id' | 'revision'>) =>
    requestResource<null>(scope(school, `posts/${part(post.id)}`), 'DELETE', undefined, undefined, {
      'If-Match': `"${post.revision}"`,
    }),
  siteSettings,
  terminateSource: (school: string, event: string, reason: string) =>
    requestResource<null>(scope(school, `source-outbox/${part(event)}/terminations`), 'POST', {
      reason,
    }),
  schools: () => requestResource<School[]>('/api/v1/schools'),
  directory: schoolClient.directory,
  schoolProfiles: schoolClient,
  updateSchool: (s: string, body: unknown) =>
    requestResource<School>(`/api/v1/schools/${part(s)}`, 'PUT', body),
  bind: (s: string) => requestResource(scope(s, 'bind'), 'POST'),
  list: <T extends Row = Row>(s: string, resource: Resource, query = '', signal?: AbortSignal) =>
    requestCollection<T>(scope(s, resource) + query, signal),
  outboxDetail: (s: string, id: string, signal?: AbortSignal) =>
    requestResource<SourceOutboxView>(
      scope(s, `source-outbox/${part(id)}`),
      'GET',
      undefined,
      signal,
    ),
  replaySource: (s: string, id: string, reason: string) =>
    requestResource(scope(s, `source-outbox/${part(id)}/replays`), 'POST', { reason }),
  cases: (s: string, query = '', signal?: AbortSignal) =>
    requestCollection<CaseManagementView>(scope(s, 'cases') + query, signal),
  caseDetail: (school: string, id: string, signal?: AbortSignal) =>
    requestResource<CaseManagementView>(scope(school, `cases/${part(id)}`), 'GET', undefined, signal),
  resolveCase: (s: string, id: string, input: ResolveCaseInput) =>
    requestResource<CaseManagementView>(scope(s, `cases/${part(id)}`), 'PUT', input),
  reviews: (s: string, query = '', signal?: AbortSignal) =>
    requestCollection<PostReview>(scope(s, 'post-reviews') + query, signal),
  review: (s: string, id: string, signal?: AbortSignal) =>
    requestResource<PostReview>(scope(s, `posts/${part(id)}/review`), 'GET', undefined, signal),
  reviewImage: (s: string, id: string, signal?: AbortSignal, variant?: 'feed') =>
    requestBinary(scope(s, `media/${part(id)}`) + (variant ? '?management=true&variant=feed' : '?management=true'), signal),
  retryPreparation: (s: string, id: string, reason: string, revision: number) =>
    requestResource(scope(s, `source-outbox/${part(id)}/preparation-retries`), 'POST', {
      reason,
      revision,
    }),
  getPost: (s: string, id: string) => requestResource<Post>(scope(s, `posts/${part(id)}`)),
  setCommentVisibility: (s: string, id: string, input: SetCommentVisibility) =>
    requestResource<Comment>(scope(s, `comments/${part(id)}/visibility`), 'PUT', input),
  commentDetail: (school: string, id: string, signal?: AbortSignal) =>
    requestResource<ManagedComment>(scope(school, `comments/${part(id)}`), 'GET', undefined, signal),
  deleteComment: (s: string, comment: Pick<Comment, 'id' | 'revision'> & { reason?: string }) =>
    requestResource<null>(scope(s, `comments/${part(comment.id)}`), 'DELETE', {
      revision: comment.revision,
      ...(comment.reason === undefined ? {} : { reason: comment.reason }),
    }),
  comments: (s: string, id: string, page = 1) =>
    requestCollection<Row>(
      scope(s, `posts/${part(id)}/comments`) + `?page[number]=${page}&page[size]=30`,
    ),
  mutate: <T = Row>(s: string, path: string, body?: unknown, method = 'POST') =>
    requestResource<T>(scope(s, path), method, body),
  async upload(s: string, file: Blob): Promise<{ url: string }> {
    if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('图片须为非空文件且不能超过 5 MiB')
    let key = uploadKeys.get(file)
    if (!key) { key = uploadKey(); uploadKeys.set(file, key) }
    return media.upload(s, await file.arrayBuffer(), 'post_image', key)
  },
}
