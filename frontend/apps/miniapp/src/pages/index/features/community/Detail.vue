<script setup lang="ts">
import CommentComposer from './CommentComposer.vue'
import { setReportPreview } from './report-preview'
import EmojiText from '../../../../shared/emoji/EmojiText.vue'
import AppIcon from '../../../../shared/AppIcon.vue'
import { plainDisplay } from '@linjian/emoji-data'
import { formatContentTime, formatContentTimestamp } from '../../../../shared/content-date'
import { provideContentClock } from '../../../../shared/use-content-clock'
const contentClock = provideContentClock()
const now = contentClock.now
import PageWindow from '../../../../shared/PageWindow.vue'
import PostActions from '../../../../features/community/post-presentation/post-actions/PostActions.vue'
import CommentItem from './CommentItem.vue'
import AuthorAvatar from '../../../../features/community/AuthorAvatar.vue'
import VerificationBadges from '../../../../features/community/VerificationBadges.vue'
import { canOpenAuthorHome, openUserHome } from '../../../../features/community/user-home-navigation'
import { onUnmounted, ref, watch, nextTick } from 'vue'
import { recordPage } from '../../../../features/statistics/activity'
import { postAuditLabel, postVisibilityLabel } from '../../../../features/community/post-status'
import { communityApi, isPersonallyHidden, type Comment, type CommentListItem } from '../../../../features/community/api'
import { requireSchool, scopeKey, onScopeChange } from '../../../../features/school-context/context'
import { session, restoreSession } from '../../../../features/identity/session'
import { saveReturnTarget, validPostTarget } from '../../../../features/identity/return-target'
import { confirm, navigate, handlePageError } from '../../../../shared/use-page'
import { confirmDeletion, deletionFailure } from './content-deletion'
import { createPostDetail } from './use-post-detail'
import { postShare, formatPostCount } from '../../../../features/community/sharing'
import { invalidatePost, invalidatedPosts, clearPostInvalidations, postRefreshVersion } from '../../../../features/community/post-invalidations'
import PostGallery from '../../../../features/media/PostGallery.vue'
import { invalidateImage } from '../../../../features/media/files'
import PageStatus from '../../../../shared/PageStatus.vue'
import PhoneBindingPanel from '../../../../features/miniapp-users/PhoneBindingPanel.vue'

const props = defineProps<{ id: string; school: string; intent?: string; comment?: string }>()
const approvedReplies = (items: CommentListItem[]) => items.filter(item => isPersonallyHidden(item) || item.audit_status === 'approved').length
const hasPendingReplies = (items: CommentListItem[]) => items.some(item => !isPersonallyHidden(item) && item.audit_status !== 'approved')
const composer = ref<InstanceType<typeof CommentComposer>>()
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const invalidationScope = () => `${scopeKey()}:${session.user?.id ?? ''}`
const key = () => `${invalidationScope()}:${props.school}:${props.id}`
const notify = (title: string) => uni.showToast({ title, icon: 'none' })
const detail = createPostDetail({
  api: communityApi, school: () => props.school, id: () => props.id, user: () => session.user?.id, key,
  scope: invalidationScope,
  invalidate: kind => invalidatePost(invalidationScope(), props.school, props.id, false, kind === 'follow' ? post.value?.author_id ?? undefined : undefined),
  failure: cause => {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required') { closeEditor(); void phone.value?.open() }
    return handlePageError(cause)
  }, notify, confirm, confirmCommentDeletion: reply => confirmDeletion(reply ? 'reply' : 'comment'),
  beforePublicAction: () => phone.value?.ensure() ?? Promise.resolve(false),
})
const { post, interaction, threads, targetComment, locating, locateError, content, parent, error, busy, loadingMore, operation, more, canInteract, canShare, page, personallyHidden, hiddenComment, preferencePending, preferenceUnconfirmed, replyValid, commentUnconfirmed } = detail
const { commentWithLike, commentLikePending, toggleCommentLike } = detail
watch(post, (current, previous) => {
  if (!current && previous) for (const source of previous.images) {
    invalidateImage(props.school, source)
    invalidateImage(props.school, source, 'feed')
  }
}, { flush: 'sync' })
const editorOpen = ref(false)
const keyboardHeight = ref(0)
watch(() => phone.value?.visible, visible => { if (visible) closeEditor() }, { flush: 'sync' })
let commentsLocated = false
const native = (globalThis as { wx?: { enableAlertBeforeUnload?: (options: { message: string }) => void; disableAlertBeforeUnload?: () => void } }).wx
watch(() => !!content.value.trim(), hasDraft => {
  if (hasDraft) native?.enableAlertBeforeUnload?.({ message: '评论尚未发送，离开将丢失草稿' })
  else native?.disableAlertBeforeUnload?.()
})
const menuBusy = ref(false)
const auxiliaryBusy = ref(false)
let visible = false
let displayEpoch = 0
let contentVersion = 0, loadedRefreshVersion = 0
function hideMenu() {
  if (typeof uni.hideShareMenu === 'function') uni.hideShareMenu({ hideShareItems: ['shareAppMessage', 'shareTimeline'] })
}
watch(canShare, allowed => {
  hideMenu()
  if (allowed && typeof uni.showShareMenu === 'function') uni.showShareMenu({ menus: ['shareAppMessage'] })
}, { flush: 'sync' })
function clear() {
  hideMenu()
  detail.reset()
  menuBusy.value = false
  editorOpen.value = false
  keyboardHeight.value = 0
  commentsLocated = false
  auxiliaryBusy.value = false
  contentVersion = 0
}
const stop = onScopeChange(() => { clearPostInvalidations(); clear() })
watch(() => [props.school, props.id], clear, { flush: 'sync' })
onUnmounted(() => {
  visible = false; displayEpoch++; hideMenu(); stop(); detail.dispose()
  native?.disableAlertBeforeUnload?.()
})
async function prepare() {
  const school = props.school
  const id = props.id
  if (!validPostTarget(school, id)) throw new Error('帖子链接无效')
  await restoreSession()
  if (school !== props.school || id !== props.id || !visible) return false
  if (!session.user?.bound_school_id) {
    saveReturnTarget(school, id, props.comment, props.intent)
    uni.navigateTo({ url: '/pages/user/login' })
    return false
  }
  const allowed = await requireSchool(school)
  return allowed && visible && school === props.school && id === props.id
}
async function load(full = false) {
  const turn = ++displayEpoch
  menuBusy.value = false
  hideMenu()
  detail.show()
  try {
    if (!(await prepare()) || turn !== displayEpoch) return
    const target = key()
    const refreshVersion = postRefreshVersion()
    const dirty = invalidatedPosts(invalidationScope(), props.school, [props.id])[0]
    const reload = full || loadedRefreshVersion !== refreshVersion || !post.value || (dirty?.content && dirty.contentVersion > contentVersion)
    if (reload) await detail.load()
    else await detail.resume()
    if (turn !== displayEpoch || target !== key() || !visible) return
    if (!error.value && post.value && props.intent === 'comments' && !commentsLocated) {
      if (props.comment && validPostTarget(props.school, props.comment)) await detail.locateComment(props.comment)
      await nextTick()
      if (turn !== displayEpoch || target !== key() || !visible) return
      scrollComments(() => { if (turn === displayEpoch && target === key() && visible) commentsLocated = true })
    }
    if (!error.value && post.value && reload) {
      loadedRefreshVersion = refreshVersion
      contentVersion = dirty?.contentVersion ?? contentVersion
      recordPage('post_open', props.school, props.id)
    }
  } catch (cause) {
    if (turn === displayEpoch && visible) {
      detail.reset()
      const message = handlePageError(cause)
      if (turn === displayEpoch && visible) error.value = message
    }
  }
}
async function focusComment(item?: Comment) {
  if (!canInteract.value || busy.value) return
  const target = key()
  if (item && content.value.trim() && parent.value?.id !== item.id) {
    if (!await confirm('保留当前正文并切换回复对象？') || target !== key() || !visible || !canInteract.value) return
  }
  if (target !== key() || !visible) return
  if (item) detail.reply(item)
  else if (!content.value.trim()) detail.cancelReply()
  if (item && parent.value?.id !== item.id) { notify('回复对象已不可用，请重新选择'); return }
  editorOpen.value = true
}
const pageScrollSelector = (selector: string) => `#post-detail-page >>> ${selector}`
function scrollComments(success?: () => void) {
  uni.pageScrollTo({ selector: pageScrollSelector(targetComment.value ? `#comment-${targetComment.value}` : '#post-comments'), duration: 200, success })
}
async function viewConversation(id: string) {
  const target = key()
  if (await detail.locateComment(id) && target === key() && visible) { await nextTick(); if (target === key() && visible) scrollComments() }
}
function closeEditor() {
  composer.value?.close()
  editorOpen.value = false
  uni.hideKeyboard?.()
}
async function submitComment(value: string) {
  if (busy.value || !canInteract.value || commentUnconfirmed.value) return
  content.value = value
  const target = key(), epoch = displayEpoch
  await detail.comment(() => {
    if (target === key() && epoch === displayEpoch && visible && !content.value) closeEditor()
  })
}
async function changeAudience() {
  if (!post.value || auxiliaryBusy.value || busy.value) return
  const target = key(), item = post.value
  const audience = item.audience === 'author_only' ? 'public' : 'author_only'
  const message = audience === 'author_only'
    ? '设为仅自己可见后，其他用户将无法查看和互动。此前被保存或转发的内容无法自动撤回。'
    : '恢复后，帖子仍需符合审核及上架要求。'
  if (!await confirm(message) || target !== key() || !visible) return
  auxiliaryBusy.value = true
  try {
    await communityApi.setAudience(props.school, props.id, { audience, revision: item.revision })
    if (target !== key()) return
    invalidatePost(invalidationScope(), props.school, props.id, true)
    await detail.load()
    if (target === key() && !error.value) notify('可见范围已更新')
  } catch (cause) {
    if (target !== key()) return
    const message = handlePageError(cause)
    await detail.load()
    if (target === key()) error.value = `${message}；已尝试重新读取，请核对当前范围后再操作`
  } finally { if (target === key()) auxiliaryBusy.value = false }
}
async function remove() {
  const item = post.value
  if (!item || !visible || !session.user?.id || item.author_id !== session.user.id || auxiliaryBusy.value || busy.value) return
  const target = key(), turn = displayEpoch, scope = invalidationScope(), school = props.school
  const current = () => target === key() && turn === displayEpoch && visible
  auxiliaryBusy.value = true
  try {
    if (!await confirmDeletion('post') || !current()) return
    if (post.value?.revision !== item.revision || post.value.author_id !== session.user?.id) {
      error.value = '帖子已更新，请核对后重新确认删除。'
      return
    }
    await communityApi.remove(school, item)
    invalidatePost(scope, school, item.id, true)
    if (!current()) return
    detail.reset()
    if (getCurrentPages().length > 1) uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/tabs/home' }) })
    else uni.switchTab({ url: '/pages/tabs/home' })
  } catch (cause) {
    if (!current()) return
    const { conflict, uncertain } = deletionFailure(cause)
    if (conflict || uncertain) {
      invalidatePost(scope, school, item.id, true)
      error.value = uncertain ? '删除结果待确认，正在核对。' : '帖子状态已变更，正在刷新。'
      await detail.load()
      if (!current()) return
      if (detail.post.value && !error.value) error.value = '请核对最新帖子后重新确认删除。'
      else if (uncertain && !detail.post.value && !error.value) error.value = '删除结果待确认，请刷新核对。'
    } else {
      const message = handlePageError(cause)
      if (current()) error.value = message
    }
  } finally { if (target === key()) auxiliaryBusy.value = false }
}
async function copyTextMenu(label: string, current: () => { content: string; content_segments?: Comment['content_segments'] } | undefined) {
  if (!visible || menuBusy.value || !current()?.content.trim()) return
  const target = key(), turn = displayEpoch
  menuBusy.value = true
  try {
    const choice = await uni.showActionSheet({ itemList: [label] })
    if (choice.tapIndex !== 0 || !visible || target !== key() || turn !== displayEpoch) return
    const item = current()
    if (!item?.content.trim()) return
    const fail = () => { if (visible && target === key() && turn === displayEpoch) notify('复制失败，请重试') }
    try { uni.setClipboardData({ data: plainDisplay(item.content, item.content_segments), fail }) } catch { fail() }
  } catch { /* The action sheet was dismissed. */ }
  finally { if (target === key() && turn === displayEpoch) menuBusy.value = false }
}
function longPressBody() {
  return copyTextMenu('复制正文', () => personallyHidden.value ? undefined : post.value)
}
function longPressComment(item: Comment) {
  return copyTextMenu('复制评论', () => {
    if (personallyHidden.value || !post.value) return undefined
    for (const thread of threads.value) {
      const found = [thread.root, ...thread.view.items].find(candidate => candidate?.id === item.id)
      if (found && !isPersonallyHidden(found) && found === item) return found
    }
    return undefined
  })
}
async function openMore() {
  if (!visible || personallyHidden.value || !post.value || busy.value || auxiliaryBusy.value) return
  const target = key()
  const turn = displayEpoch
  const choices: { label: string; action: () => unknown }[] = []
  if (canInteract.value) {
    choices.push({ label: interaction.value?.collected ? '取消收藏' : '收藏', action: () => detail.react('collect') })
    if (post.value.author_id && post.value.author_id !== session.user?.id) choices.push({ label: interaction.value?.author_followed ? '取消关注' : '关注作者', action: () => detail.follow() })
  }
  if (post.value.author_id === session.user?.id) {
    if (!post.value.admin_author_only || post.value.audience !== 'author_only') choices.push({ label: post.value.audience === 'author_only' ? '恢复公开' : '设为仅自己可见', action: changeAudience })
    choices.push({ label: '编辑', action: () => navigate(`/pages/community/edit?school=${encodeURIComponent(props.school)}&id=${encodeURIComponent(props.id)}`) })
    choices.push({ label: '删除帖子', action: remove })
  }
  if (post.value.author_id !== session.user?.id) choices.push({ label: '不感兴趣（屏蔽这条帖子，仅对你生效）', action: () => detail.preference('post', props.id, true) })
  choices.push({ label: '举报', action: () => openReport() })
  const publishedAt = post.value.display_published_at
  choices.push({ label: '查看发布时间', action: () => uni.showModal({ title: '发布时间', content: formatContentTimestamp(publishedAt), showCancel: false }) })
  try {
    const choice = await uni.showActionSheet({ itemList: choices.map(item => item.label) })
    if (target !== key() || turn !== displayEpoch || !visible || personallyHidden.value || !post.value) return
    await choices[choice.tapIndex]?.action()
  } catch { /* The action sheet was dismissed. */ }
}
function openReport(comment?: Comment) {
  if (!visible || auxiliaryBusy.value || !post.value) return
  if (comment && (!session.user?.id || comment.author_id === session.user.id)) return
  const kind = comment ? 'comment' : 'post'
  setReportPreview({ school: props.school, post: props.id, target: comment?.id ?? props.id, account: session.user?.id, text: comment ? `${comment.author_name || '校园成员'}：${comment.content || '评论内容'}` : (post.value.content || post.value.title || '动态内容') })
  const target = comment ? `&comment=${encodeURIComponent(comment.id)}` : ''
  navigate(`/pages/index/report?school=${encodeURIComponent(props.school)}&id=${encodeURIComponent(props.id)}&kind=${kind}${target}`)
}
defineExpose({
  show: () => { contentClock.start(); visible = true; return load() },
  hide: () => { contentClock.stop(); closeEditor(); visible = false; displayEpoch++; keyboardHeight.value = 0; menuBusy.value = false; detail.hide(); hideMenu(); phone.value?.close() },
  refresh: () => load(true),
  loadMore: detail.next,
  share: () => postShare(interaction.value, props.school, props.id, canShare.value),
})
</script>
<template>
  <PhoneBindingPanel ref="phone" />
  <view class="page compact-page detail-page">
    <PageStatus :busy="busy" :error="editorOpen ? '' : error" @retry="load(true)" />
    <view v-if="personallyHidden" class="card hidden-content">
      <text class="muted">该帖子已被你屏蔽，无法查看详情</text>
      <button class="text-action lj-button--plain" :disabled="preferencePending.includes(`post:${props.id}`)" @tap="detail.restorePreference('post', props.id)">{{ preferenceUnconfirmed.includes(`post:${props.id}`) ? '重试核对' : '取消不喜欢' }}</button>
      <button class="text-action lj-button--plain" @tap="navigate('/pages/tabs/home')">返回列表</button>
    </view>
    <template v-if="post && !personallyHidden">
      <view class="card">
        <view v-if="post.is_top" class="post-pin-label" aria-label="学校置顶"><view class="post-pin-icon" aria-hidden="true" /><text>置顶</text></view>
        <view class="post-author-row">
          <button class="author-home-button lj-button--plain" :disabled="!canOpenAuthorHome(post.author_id, post.account_state)" :aria-label="`进入${post.author_name || '作者'}的个人主页`" @tap.stop="openUserHome(post.author_id, post.account_state)"><AuthorAvatar :source="post.account_state === 'cancelled' ? null : post.author_avatar_url" :author="post.author_id" :version="post.account_state === 'cancelled' ? null : post.author_avatar_version" /></button>
          <button class="post-byline author-home-button lj-button--plain" :disabled="!canOpenAuthorHome(post.author_id, post.account_state)" @tap.stop="openUserHome(post.author_id, post.account_state)">
            <view class="post-author-heading">
              <text class="post-author-name">{{ post.author_name || '校园成员' }}</text>
              <VerificationBadges v-if="post.account_state !== 'cancelled'" :badges="post.verification_badges" />
            </view>
            <text class="post-date muted" :aria-label="`发布于${formatContentTimestamp(post.display_published_at)}`">{{ formatContentTime(post.display_published_at, new Date(now)) }}</text>
          </button>
          <button class="post-more-button mini-button lj-button--plain" size="mini" aria-label="更多操作" :disabled="busy || auxiliaryBusy" @tap="openMore"><text aria-hidden="true">⋯</text></button>
        </view>
        <view v-if="post.title" class="heading"><EmojiText :text="post.title" :segments="post.title_segments" /></view>
        <text v-if="post.visibility !== 'visible'" class="muted">状态：{{ postVisibilityLabel(post.visibility) }}</text>
        <view class="body" @longpress="longPressBody"><EmojiText :text="post.content" :segments="post.content_segments" /></view>
        <PostGallery :school="props.school" :sources="post.images" :items="post.image_items" />
        <view class="row"><text v-for="tag in post.tags" :key="tag" class="tag">#{{ tag }}</text></view>
        <text v-if="post.admin_author_only" class="muted">管理员已限制公开</text>
        <text v-if="post.audience === 'author_only'" class="muted">🔒 仅自己可见 · 其他用户不可见，平台仍可按权限审核。</text>
        <text v-if="post.author_id === session.user?.id && postAuditLabel(post.audit_status)" class="muted">{{ postAuditLabel(post.audit_status) }}</text>
        <text v-if="!canInteract" class="muted">当前帖子或账号状态不支持互动，请刷新核对。</text>
      </view>
      <view id="post-comments" class="card">
        <text class="title">评论{{ post.comment_count > 0 ? ` ${formatPostCount(post.comment_count)}` : '' }}</text>
        <view v-if="!threads.length && !busy"><text class="muted">还没有评论，来说两句</text><button class="mini-button lj-button--plain" size="mini" :disabled="!canInteract" @tap="focusComment()">写评论</button></view>
        <view id="post-comments-anchor" />
        <PageWindow :page="page" :busy="busy || loadingMore" :anchor="pageScrollSelector('#post-comments-anchor')" @previous="detail.loadComments" />
        <view v-if="hiddenComment" class="hidden-content"><text class="muted">该评论已被你屏蔽</text><button class="text-action lj-button--plain" :disabled="locating" @tap="viewConversation(hiddenComment)">查看折叠位置</button></view>
        <text v-if="locating" class="muted">正在定位评论…</text>
        <view v-if="locateError" class="error"><text>评论定位失败：{{ locateError }}</text><button v-if="props.comment" class="mini-button lj-button--plain" size="mini" :disabled="locating" @tap="viewConversation(props.comment)">重试定位</button></view>
        <view v-for="thread in threads" :key="thread.id" class="comment-thread">
          <CommentItem v-if="thread.root" :item="commentWithLike(thread.root)" :user-id="session.user?.id" :busy="busy || auxiliaryBusy" :can-interact="canInteract" :can-delete="!isPersonallyHidden(thread.root) && detail.canDeleteComment(thread.root)" :highlighted="targetComment === thread.root.id" @reply="focusComment" @copy="longPressComment" @remove="detail.removeComment" :preference-busy="preferencePending.includes(`comment:${thread.root.id}`)" :uncertain="preferenceUnconfirmed.includes(`comment:${thread.root.id}`)" @dislike="item => detail.preference('comment', item.id, true)" @restore="id => detail.restorePreference('comment', id)" @context="viewConversation" :like-busy="commentLikePending.has(thread.root.id)" @like="toggleCommentLike" @report="openReport" />
          <text v-else class="muted unavailable-root">原评论已不可用</text>
          <view class="thread-replies">
            <CommentItem v-for="item in thread.view.items" :key="item.id" :item="commentWithLike(item)" :user-id="session.user?.id" :busy="busy || auxiliaryBusy" :can-interact="canInteract" :can-delete="!isPersonallyHidden(item) && detail.canDeleteComment(item)" :highlighted="targetComment === item.id" @reply="focusComment" @copy="longPressComment" @remove="detail.removeComment" :preference-busy="preferencePending.includes(`comment:${item.id}`)" :uncertain="preferenceUnconfirmed.includes(`comment:${item.id}`)" @dislike="item => detail.preference('comment', item.id, true)" @restore="id => detail.restorePreference('comment', id)" @context="viewConversation" :like-busy="commentLikePending.has(item.id)" @like="toggleCommentLike" @report="openReport" />
            <text v-if="thread.view.error" class="error">回复加载失败：{{ thread.view.error }}</text>
            <PageWindow v-if="thread.view.expanded" :page="thread.view.page" :busy="thread.view.loading || busy" @previous="page => detail.loadReplies(thread.id, page)" />
            <view class="row thread-controls">
              <button v-if="!thread.view.expanded && (thread.has_more_replies ?? (thread.reply_count > approvedReplies(thread.view.items) || hasPendingReplies(thread.view.items)))" class="mini-button lj-button--multiline lj-button--plain" size="mini" :disabled="busy || thread.view.loading" @tap="detail.loadReplies(thread.id)">{{ thread.reply_count > approvedReplies(thread.view.items) ? `─ 展开剩余 ${thread.reply_count - approvedReplies(thread.view.items)} 条回复 ⌄` : '─ 展开回复 ⌄' }}</button>
              <button v-if="thread.view.expanded && (thread.view.more || thread.view.error)" class="mini-button lj-button--multiline lj-button--plain" size="mini" :disabled="busy || thread.view.loading" @tap="detail.loadReplies(thread.id, thread.view.error ? thread.view.requestedPage : thread.view.page + 1)">{{ thread.view.loading ? '正在加载…' : thread.view.error ? '重试加载' : '更多回复' }}</button>
              <button v-if="thread.view.expanded" class="mini-button lj-button--plain" size="mini" :disabled="busy" @tap="detail.collapseThread(thread.id)">收起回复</button>
              <text v-if="thread.view.loading" class="muted">正在加载回复…</text>
            </view>
          </view>
        </view>
        <button class="lj-button--multiline lj-button--plain" v-if="more" :disabled="busy || loadingMore" @tap="detail.next()">{{ page % 3 === 0 ? '下一组评论' : '更多评论' }}</button>
      </view>
      <CommentComposer ref="composer" :key="key()" v-model="content" :open="editorOpen" :school="props.school" :replying="!!parent" :disabled="busy || !canInteract" :submit-disabled="commentUnconfirmed || !!(parent && !replyValid)" :submitting="operation === 'comment'" :placeholder="parent ? `回复 @${parent.authorName}` : '友善交流，留下你的评论'" :message="!!error || commentUnconfirmed" :unconfirmed="commentUnconfirmed" @keyboard-height="keyboardHeight = $event" @submit="submitComment" @close="closeEditor">
        <template #context><view v-if="parent" class="editor-quote"><text>回复 @{{ parent.authorName }} · </text><EmojiText :text="parent.excerpt" :segments="parent.excerptSegments" /></view><button class="mini-button lj-button--plain" size="mini" :disabled="busy" @tap="detail.cancelReply()">取消回复</button></template>
        <template #message><text v-if="error && !commentUnconfirmed" class="error" role="alert">{{ error }}</text><view v-if="commentUnconfirmed" class="composer-unconfirmed"><text class="error" role="alert">{{ error || '发送结果待核对，暂不能重发。' }}</text><text class="muted">刷新后的空列表也可能是待审核，不能证明发送失败。</text><button class="mini-button lj-button--plain" size="mini" :disabled="busy" @tap="detail.resume()">刷新评论核对结果</button></view></template>
      </CommentComposer>
      <view v-if="!editorOpen && !keyboardHeight" class="post-actions">
        <button class="write-comment action-button lj-button--plain" :class="{ 'write-comment--disabled': busy || !canInteract }" :disabled="busy || !canInteract" aria-label="写评论" @tap="focusComment()"><AppIcon name="posts" :size="34" /><text class="write-comment-label">写下你的评论…</text></button>
        <PostActions mode="detail" :like-count="post.like_count" :comment-count="post.comment_count" :liked="!!interaction?.liked" :busy="operation === 'reaction'" :can-like="!busy && canInteract" :can-share="canShare" @like="detail.react('like')" @comment="scrollComments()" />
      </view>
    </template>
  </view>
</template>
<style scoped>
.author-home-button { min-width: 44px; min-height: 44px; margin: 0; padding: 0; background: transparent; border: 0; display: flex; align-items: center; text-align: left; font-size: 28rpx; line-height: 1.5; }
.post-author-row { display: flex; align-items: center; gap: 20rpx; margin-bottom: 16rpx; }
.post-author-row > .author-home-button:first-child { flex-shrink: 0; }
.post-author-row .post-byline { flex: 1; min-width: 0; flex-direction: column; align-items: stretch; justify-content: center; gap: 0; }
.post-author-heading { display: flex; align-items: center; gap: 8rpx; min-width: 0; }
.post-author-name, .post-date { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.post-author-name { font-weight: 600; text-align: left; }
.page.detail-page { display: flex; flex-direction: column; min-height: 100vh; box-sizing: border-box; padding-bottom: 0; }
.post-actions { position: sticky; bottom: 0; z-index: 20; margin-top: auto; flex-shrink: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px)); background: #fff; border-top: 1px solid #e7edeb; box-shadow: 0 -5px 18px rgba(40, 63, 50, .06); }
.post-actions .action-button { display: flex; align-items: center; justify-content: center; gap: 4rpx; min-height: 44px; min-width: 44px; padding: 0 8rpx; margin: 0; background: transparent; font-size: 14px; line-height: 20px; border: 0; }
.post-actions .action-button::after { border: 0; }
.post-actions .write-comment { min-width: 44px; flex: 1 1 144px; justify-content: flex-start; gap: 8px; padding: 4px 12px; border-radius: 22px; background: #f1f5f3; color: #84918b; text-align: left; }
.post-actions .write-comment .write-comment-label { min-width: 0; overflow-wrap: anywhere; }
.post-actions .write-comment.write-comment--disabled { opacity: .42; }
.detail-page .mini-button { min-height: var(--linjian-button-height); min-width: 48px; display: inline-flex; align-items: center; justify-content: center; font-size: 14px; line-height: 20px; }
.detail-page .post-more-button { width: 44px; min-width: 44px; height: 44px; padding: 0; border: 0; background: transparent; color: #6b7280; font-size: 40rpx; }
.post-more-button::after { border: none; }
.detail-page .row { gap: 8rpx; }
.comment-thread { border-bottom: 1px solid #eef2f7; }
.thread-replies { padding-left: 92rpx; }
.thread-controls { flex-wrap: wrap; padding-bottom: 8rpx; }
.detail-page .thread-controls .mini-button, .detail-page .text-action { min-width: 44px; min-height: 44px; margin: 0; padding: 0 8rpx; background: transparent; border: 0; color: #737780; font-size: 14px; line-height: 20px; border-radius: 0; }
.thread-controls .mini-button::after, .text-action::after { border: 0; }
.hidden-content { display: flex; flex-wrap: wrap; align-items: center; gap: 8rpx; }
.unavailable-root { display: block; padding: 20rpx 0; }
.composer-unconfirmed { display: flex; flex-direction: column; align-items: flex-start; }
.composer-unconfirmed .mini-button, .editor-quote + .mini-button { min-height: 44px; }
.editor-quote { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 24rpx; color: #737780; }
</style>
