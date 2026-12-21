import { EmojiText } from '../../shared/emoji/emoji-text'
import { Button, Card, Dropdown } from 'antd'
import { DislikeOutlined, MoreOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { label } from '../../shared/label'
import { useDialogs } from '../../shared/use-dialogs'
import { workspace, communityApi, postImageAssetIds, isPersonallyHidden, type PersonallyHiddenPost, type Post, type Row, type User } from './api'
import { PrivateGallery } from '../../shared/private-gallery'
import type { CommunityAction } from './actions'
import { formatContentDate, formatContentDateTime } from '../../shared/content-date'
import { AuthorAvatar } from './author-avatar'
import { HiddenContent, type ContentPreferences } from './content-preferences'

export function PostCards({
  school: s,
  user,
  posts,
  reactions,
  follows,
  busy,
  run,
  onEdit,
  detail = false,
  showTime = false,
  preferences,
}: {
  school: string
  user: User
  posts: (Post | PersonallyHiddenPost)[]
  reactions: Row[]
  follows: Row[]
  busy: boolean
  run: CommunityAction
  onEdit: (post: Post) => void
  detail?: boolean
  showTime?: boolean
  preferences?: ContentPreferences
}) {
  const dialogs = useDialogs()
  return (
    <>
      {dialogs.contextHolder}
      {posts.map((p) => isPersonallyHidden(p) || preferences?.hidden('post', p.id) ? <Card key={p.id} className="community-card community-folded-card">
        <div className="community-post-author-row">
          <AuthorAvatar school={s} userId={user.id} authorId={p.author_id} source={p.author_avatar_url} version={p.author_avatar_version} />
          <span className="community-post-author">{label(p.author_name)}</span>
        </div>
        {preferences && !detail ? <HiddenContent type="post" id={p.id} preferences={preferences} /> : <p role="status">该帖子已被你屏蔽</p>}
      </Card> : (
        <Card className="community-card" key={p.id}>
          <div className="community-post-author-row">
            <AuthorAvatar school={s} userId={user.id} authorId={p.author_id} source={p.author_avatar_url} version={p.author_avatar_version} />
            <span className="community-post-author">{label(p.author_name)}</span>
            <time className="community-post-time" dateTime={p.display_published_at}>{(showTime ? formatContentDateTime : formatContentDate)(p.display_published_at)}</time>
            {p.author_id !== user.id && preferences && <Dropdown trigger={['click']} menu={{ items: [
              { key: 'dislike', label: '不感兴趣（屏蔽这条帖子，仅对你生效）', icon: <DislikeOutlined />, disabled: preferences.busy('post', p.id), onClick: () => void preferences.set('post', p.id, true) },
            ] }}><Button className="community-post-more" type="text" aria-label="帖子更多操作" icon={<MoreOutlined />} /></Dropdown>}
          </div>
          {preferences?.failure('post', p.id) && <p role="alert">{preferences.failure('post', p.id)}<Button onClick={() => void preferences.set('post', p.id, true)}>重试屏蔽</Button></p>}
          {p.title && <h2><Link to={`/community/${s}/posts/${p.id}`}>{<EmojiText text={p.title} segments={p.title_segments} />}</Link></h2>}
          <p className={`text-content${detail ? '' : ' post-content-preview'}`}><EmojiText text={p.content} segments={p.content_segments} /></p>
          {!detail && <Link to={`/community/${s}/posts/${p.id}`} aria-label={`查看全文：${p.display_label}`}>查看全文</Link>}
          <PrivateGallery sources={p.images} load={(source, signal, variant) => workspace.reviewImage(s, postImageAssetIds(s, [source])[0]!, signal, variant)} />
          {p.audience === 'author_only' && <p>🔒 仅自己可见 · 其他用户不可见，平台仍可按权限审核。</p>}
          {detail && p.admin_author_only && p.author_id === user.id && <p>管理员已限制公开</p>}
          {(p.audit_status !== 'approved' || p.visibility !== 'visible') && <p className="community-comment-meta">
            {p.audit_status !== 'approved' && (p.audit_status === 'pending' ? '待审核' : '审核未通过')}{p.visibility !== 'visible' && ' · 已隐藏'}
          </p>}
          <div className="community-nav">
            {(['like', 'collect'] as const).map((kind) => {
              const active = reactions.some((r) => r.post_id === p.id && r.kind === kind)
              return (
                <Button
                  key={kind}
                  disabled={busy || p.admin_author_only || (!active && p.audience === 'author_only') || p.audit_status !== 'approved' || p.visibility !== 'visible'}
                  onClick={() =>
                    run(() =>
                      workspace.mutate(
                        s,
                        `posts/${p.id}/reactions/${kind}`,
                        undefined,
                        active ? 'DELETE' : 'PUT',
                      ),
                    )
                  }
                >
                  {active ? '取消' : ''}
                  {kind === 'like' ? '点赞' : '收藏'}
                </Button>
              )
            })}
            {!!p.author_id && p.author_id !== user.id && (
              <Button
                disabled={busy}
                onClick={() => {
                  const authorId = p.author_id
                  if (!authorId || authorId === user.id) return
                  run(() =>
                    workspace.mutate(
                      s,
                      `follows/${authorId}`,
                      undefined,
                      follows.some((f) => f.id === authorId) ? 'DELETE' : 'PUT',
                    ),
                  )
                }}
              >
                关注 / 取消关注作者
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={async () => {
                const content = await dialogs.prompt('举报原因')
                if (content)
                  void run(() =>
                    workspace.mutate(s, 'cases', { kind: 'report', post_id: p.id, content }),
                  )
              }}
            >
              举报
            </Button>
            {p.author_id === user.id && (
              <>
                {(!p.admin_author_only || p.audience !== 'author_only') && <Button disabled={busy} onClick={async () => {
                  const audience = p.audience === 'author_only' ? 'public' : 'author_only'
                  if (await dialogs.confirm(audience === 'author_only' ? '设为仅自己可见后，其他用户将无法查看和互动。此前被保存或转发的内容无法自动撤回。' : '恢复后，帖子仍需符合审核及上架要求。'))
                    void run(async () => {
                      try { await communityApi.setAudience(s, p.id, { audience, revision: p.revision }) }
                      catch (cause) { await communityApi.post(s, p.id); throw cause }
                    })
                }}>{p.audience === 'author_only' ? '恢复公开' : '设为仅自己可见'}</Button>}
                <Button
                  onClick={() => {
                    onEdit(p)
                  }}
                >
                  编辑
                </Button>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    if (await dialogs.confirm('确认删除这条内容？'))
                      void run(() =>
                        workspace.deletePost(s, p),
                      )
                  }}
                >
                  删除
                </Button>
              </>
            )}
          </div>
        </Card>
      ))}
    </>
  )
}
