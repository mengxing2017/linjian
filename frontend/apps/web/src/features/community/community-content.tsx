import { useContentDateRefresh } from '../../shared/content-date'
import { postImageAssetIds } from './api'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, ConfigProvider, Form, Input, Select } from 'antd'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSchools, useSchoolDirectory } from '../school-context'
import { PaginationControls } from '../../shared/pagination-controls'
import { workspace, communityApi, isContentHidden, type User, type Post } from './api'
import { PostCards } from './post-cards'
import { PostComments } from './post-comments'
import { PostEditor } from './post-editor'
import { notifySuccess } from '../../shared/notify'
import { ProfilePanel } from './profile-panel'
import { Notifications } from './notifications'
import { FeedbackForm } from './feedback-form'
import { useSiteTitle } from '../site'
import { ContentPreferenceList, HiddenContent, UndoContentPreference, useContentPreferences } from './content-preferences'
import { useOperationScope } from '../../shared/use-operation-scope'

export function CommunityContent({ user }: { user: User }) {
  useContentDateRefresh()
  const [commentForm] = Form.useForm()
  const params = useParams()
  useSiteTitle(params.id ? '帖子详情' : '校园社区')
  const location = useLocation()
  const navigate = useNavigate()
  const cache = useQueryClient()
  const schools = useSchools()
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('school') ?? '')
  const school = schools.data?.find(
    (v) => v.id === (params.school || selected || user.bound_school_id || schools.data[0]?.id),
  )
  const s = school?.id ?? ''
  const [directoryDraft, setDirectoryDraft] = useState('')
  const [directoryQuery, setDirectoryQuery] = useState({ search: '', page: 1 })
  const directory = useSchoolDirectory(directoryQuery.search, directoryQuery.page, user.id, schools.isSuccess && !s)
  const [search, setSearch] = useState(''),
    [view, setView] = useState(
      new URLSearchParams(window.location.search).get('service') ?? 'feed',
    ),
    [page, setPage] = useState(1),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [images, setImages] = useState<string[]>([]),
    [editing, setEditing] = useState<Post>()
  const preferences = useContentPreferences(s, user.id, () => { setPage(1); setCommentPage(1) })
  const pending = useRef(false)
  const capture = useOperationScope(`${user.id}:${s}:${view}:${params.id ?? ''}`)
  useEffect(() => {
    setView(new URLSearchParams(location.search).get('service') ?? 'feed')
    setPage(1)
  }, [location.search, location.pathname])
  const posts = useQuery({
    queryKey: ['business', s, 'feed', user.id, search, view, page],
    queryFn: () => communityApi.posts(s, {
      search, page, pageSize: 20, mine: view === 'mine',
      ...(['collect', 'following'].includes(view) ? { kind: view as 'collect' | 'following' } : {}),
    }),
    enabled: !!s,
  })
  const detail = useQuery({
    queryKey: ['business', s, 'post', user.id, params.id],
    queryFn: () => communityApi.post(s, params.id!),
    enabled: !!s && !!params.id,
  })
  const [commentPage, setCommentPage] = useState(1),
    [noticePage, setNoticePage] = useState(1)
  useEffect(() => {
    setCommentPage(1)
    if (params.id) commentForm.resetFields()
  }, [s, params.id, user.id, commentForm])
  const comments = useQuery({
    queryKey: ['business', s, 'comment-threads', params.id, user.id, commentPage],
    queryFn: () => communityApi.commentThreads(s, params.id!, commentPage),
    enabled: !!s && !!params.id && !preferences.hidden('post', params.id) && !isContentHidden(detail.error),
    gcTime: 0,
  })
  const reactions = useQuery({
    queryKey: ['business', s, 'reactions', user.id],
    queryFn: () => workspace.list(s, 'reactions'),
    enabled: !!s,
  })
  const notices = useQuery({
    queryKey: ['business', s, 'notifications', user.id, noticePage],
    queryFn: () => workspace.list(s, 'notifications', `?page[number]=${noticePage}&page[size]=30`),
    enabled: !!s,
  })
  const follows = useQuery({
    queryKey: ['business', s, 'follows', user.id],
    queryFn: () => workspace.list(s, 'follows'),
    enabled: !!s,
  })
  async function run(action: () => Promise<unknown>, options?: { refreshFailure: string }) {
    if (pending.current) return
    const active = capture()
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      try {
        await cache.invalidateQueries({ queryKey: ['business'] }, { throwOnError: !!options })
      } catch (cause) {
        if (!options) throw cause
        if (active()) setError(options.refreshFailure)
      }
    } catch (e) {
      if (active()) {
        setError((e as Error).message)
        await cache.invalidateQueries({ queryKey: ['business'] })
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  async function publish(values: { title: string; content: string; tags?: string[]; audience?: 'public' | 'author_only' }) {
    await run(async () => {
      await workspace.mutate(
        s,
        editing ? `posts/${editing.id}` : 'posts',
        {
          audience: values.audience,
          title: values.title,
          content: values.content,
          image_asset_ids: postImageAssetIds(s, images),
          tags: values.tags ?? [],
          revision: editing?.revision,
        },
        editing ? 'PUT' : 'POST',
      )
      notifySuccess(editing ? '内容已保存并重新提交审核' : '内容已提交审核')
      setEditing(undefined)
      setImages([])
      setView('mine')
    })
  }
  if (!s && schools.isPending) return <p role="status">正在加载学校…</p>
  if (!s && schools.error) return <Alert type="error" title={schools.error.message} action={<Button onClick={() => void schools.refetch()}>重试</Button>} />
  if (!s)
    return (
      <section>
        <h1>绑定学校</h1>
        <p>绑定后不能自行换校，请确认学校。</p>
        <Input.Search
          aria-label="搜索绑定学校"
          placeholder="搜索学校名称、简称或区域"
          value={directoryDraft}
          onChange={event => setDirectoryDraft(event.target.value)}
          onSearch={value => setDirectoryQuery({ search: value.trim(), page: 1 })}
          allowClear
          enterButton="搜索"
          disabled={busy}
        />
        {directory.isFetching && <p role="status">正在加载学校目录…</p>}
        {directory.error && <Alert type="error" title={directory.error.message} action={<Button onClick={() => void directory.refetch()}>重试学校目录</Button>} />}
        {directory.isSuccess && !directory.isFetching && !directory.data.items.length && <p>{directoryQuery.search ? '未找到匹配的学校' : '暂无可绑定学校'}</p>}
        {!directory.isFetching && !directory.error && directory.data?.items.map((v) => (
          <Button
            key={v.id}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await workspace.bind(v.id)
                await cache.invalidateQueries({ queryKey: ['schools'] })
                await cache.invalidateQueries({ queryKey: ['session'] })
              })
            }
          >
            {v.name}
          </Button>
        ))}
        <PaginationControls page={directoryQuery.page} more={directory.data?.page?.has_more} busy={busy || directory.isFetching} subject="学校" change={page => setDirectoryQuery(current => ({ ...current, page }))} />
        {error && <Alert type="error" showIcon title={<>{error}</>} />}
      </section>
    )
  const hiddenPost = !!params.id && (preferences.hidden('post', params.id) || isContentHidden(detail.error))
  const list = hiddenPost || (params.id && detail.isError) ? [] : params.id ? (detail.data ? [detail.data] : []) : (posts.data?.items ?? [])
  const filtered = list
    .filter(
      (p) =>
        view !== 'collect' ||
        reactions.data?.items.some((r) => r.post_id === p.id && r.kind === 'collect'),
    )
    .filter((p) => view !== 'following' || follows.data?.items.some((f) => f.id === p.author_id))
  return (
    <ConfigProvider theme={{ token: { colorPrimary: school?.theme_primary || '#6A5AF9' } }}>
      <div>
        <h1>{school?.name}</h1>
        <UndoContentPreference preferences={preferences} />
        <Select
          className="full-width"
          aria-label="学校"
          showSearch
          optionFilterProp="label"
          popupMatchSelectWidth={false}
          value={s}
          options={schools.data?.map(v => ({ value: v.id, label: v.name }))}
          onChange={async (value) => {
            await cache.cancelQueries({ queryKey: ['business'] })
            cache.removeQueries({ queryKey: ['business'] })
            setSelected(value)
          }}
        />
        <nav className="community-nav">
          {[
            ['feed', '发现'],
            ['mine', '我的发布'],
            ['collect', '收藏'],
            ['following', '关注动态'],
            ['publish', '发布'],
            ['notifications', '消息'],
            ['profile', '个人信息'],
            ['preferences', '不喜欢的内容'],
            ['feedback', '反馈'],
          ].map(([key, title]) => (
            <Button
              type={view === key ? 'primary' : 'default'}
              key={key}
              aria-current={view === key ? 'page' : undefined}
              onClick={() => {
                setView(key)
                setPage(1)
              }}
            >
              {title}
            </Button>
          ))}
        </nav>
        {(error || preferences.error || posts.error || (detail.error && !isContentHidden(detail.error))) && (
          <Alert
            type="error"
            showIcon
            title={<>{error || preferences.error || posts.error?.message || detail.error?.message}</>}
          />
        )}
        {['feed', 'mine', 'collect', 'following'].includes(view) && (
          <>
            <Input.Search
              aria-label="搜索校园内容"
              enterButton="搜索"
              onSearch={(value) => {
                setSearch(value)
                setPage(1)
              }}
            />
            <PostCards
              school={s}
              user={user}
              posts={filtered}
              detail={!!params.id}
              showTime={!params.id && (view === 'feed' || view === 'following')}
              preferences={preferences}
              reactions={reactions.data?.items ?? []}
              follows={follows.data?.items ?? []}
              busy={busy}
              run={run}
              onEdit={(post) => {
                setEditing(post)
                setImages(post.images)
                setView('publish')
              }}
            />
            {hiddenPost && <HiddenContent type="post" id={params.id!} preferences={preferences} />}
            {!filtered.length && !hiddenPost && <p>暂无内容</p>}
            {!params.id && (
              <PaginationControls
                page={page}
                more={posts.data?.page?.has_more}
                busy={posts.isFetching}
                change={setPage}
              />
            )}
            {params.id && !hiddenPost && !detail.isError && (
              <PostComments
                readOnly={detail.data?.audience === 'author_only'}
                form={commentForm}
                school={s}
                postId={params.id}
                user={user}
                threads={detail.isError ? [] : comments.data?.items ?? []}
                busy={busy}
                fetching={comments.isFetching}
                page={commentPage}
                more={comments.data?.page?.has_more}
                onPage={setCommentPage}
                run={run}
                error={error || comments.error?.message}
                onRetry={() => void comments.refetch()}
                targetCommentId={new URLSearchParams(location.search).get('comment') ?? ''}
                refreshVersion={comments.dataUpdatedAt}
              />
            )}
          </>
        )}
        {view === 'publish' && (
          <PostEditor
            key={`${s}:${editing?.id ?? 'new'}`}
            school={s}
            editing={editing}
            images={images}
            setImages={setImages}
            busy={busy}
            run={run}
            publish={publish}
            error={error}
          />
        )}
        {view === 'notifications' && (
          <Notifications
            school={s}
            items={notices.data?.items ?? []}
            page={noticePage}
            more={notices.data?.page?.has_more}
            fetching={notices.isFetching}
            busy={busy}
            onPage={setNoticePage}
            run={run}
          />
        )}
        {view === 'preferences' && <ContentPreferenceList key={`${s}:${user.id}`} school={s} userId={user.id} />}
        {view === 'profile' && (
          <ProfilePanel
            key={s}
            school={s}
            user={user}
            follows={follows.data?.items ?? []}
            busy={busy}
            run={run}
            error={error}
          />
        )}
        {view === 'feedback' && <FeedbackForm key={s} school={s} busy={busy} run={run} error={error} onReturn={() => {
          setError(''); setSelected(s); setView('feed')
          navigate(`/community?school=${encodeURIComponent(s)}`)
        }} onContinue={() => setError('')} />}
        {error.includes('刷新失败') && <Button disabled={busy} onClick={() => void run(async () => {
          await cache.invalidateQueries({ queryKey: ['session'] }, { throwOnError: true })
          await cache.invalidateQueries({ queryKey: ['business'] }, { throwOnError: true })
        })}>重试刷新</Button>}
      </div>
    </ConfigProvider>
  )
}
