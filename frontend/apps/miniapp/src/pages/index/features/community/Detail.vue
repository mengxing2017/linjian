<script setup lang="ts">
import CommentComposer from './CommentComposer.vue'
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
import { openUserHome } from '../../../../features/community/user-home-navigation'
import { onUnmounted, ref, watch, nextTick } from 'vue'
import { recordPage } from '../../../../features/statistics/activity'
import { postAuditLabel, postVisibilityLabel } from '../../../../features/community/post-status'
import { communityApi, isPersonallyHidden, type Comment, type CommentListItem, type CommentReportReason } from '../../../../features/community/api'
import { requireSchool, scopeKey, onScopeChange } from '../../../../features/school-context/context'
import { session, restoreSession } from '../../../../features/identity/session'
import { saveReturnTarget, validPostTarget } from '../../../../features/identity/return-target'
import { confirm, navigate, handlePageError } from '../../../../shared/use-page'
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
  api: communityApi, school: () => props.school, id: () => props.id, key,
  scope: invalidationScope,
  invalidate: kind => invalidatePost(invalidationScope(), props.school, props.id, false, kind === 'follow' ? post.value?.author_id ?? undefined : undefined),
  failure: cause => {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required') { closeEditor(); void phone.value?.open() }
    return handlePageError(cause)
  }, notify, confirm,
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
const reason = ref('')
const reporting = ref(false)
const reportCommentId = ref<string>()
const reportCategory = ref<number>()
const reportReasons: { value?: CommentReportReason; label: string }[] = [
  { label: '请选择举报原因' },
  { value: 'spam', label: '垃圾信息或广告' },
  { value: 'harassment', label: '辱骂或骚扰' },
  { value: 'privacy', label: '侵犯隐私' },
  { value: 'other', label: '其他' },
]
const reportError = ref('')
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
  cancelReport()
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
  if (!post.value || auxiliaryBusy.value || busy.value) return
  const target = key()
  const item = post.value
  if (!(await confirm('确认删除这条动态？')) || target !== key() || !visible) return
  auxiliaryBusy.value = true
  try {
    await communityApi.remove(props.school, item)
    if (target !== key()) return
    invalidatePost(invalidationScope(), props.school, props.id, true)
    detail.reset()
    if (visible) uni.navigateBack()
  } catch (cause) {
    if (target === key()) { const message = handlePageError(cause); if (target === key()) error.value = message }
  } finally { if (target === key()) auxiliaryBusy.value = false }
}
async function report() {
  if (!visible || !reporting.value || !post.value || auxiliaryBusy.value || busy.value) return
  const comment = reportCommentId.value
  const category = reportReasons[reportCategory.value ?? -1]?.value
  if (comment && !category) { reportError.value = '请选择举报原因'; return }
  if ((!comment || category === 'other') && !reason.value.trim()) { reportError.value = '请填写举报说明'; return }
  const target = key()
  const turn = displayEpoch
  const draft = reason.value
  reportError.value = ''
  auxiliaryBusy.value = true
  try {
    if (comment && category) await communityApi.reportComment(props.school, comment, { reason_category: category, description: draft })
    else await communityApi.report(props.school, props.id, draft)
    if (target !== key() || turn !== displayEpoch) return
    cancelReport()
    if (visible) notify(comment ? '评论举报已受理' : '已提交举报')
  } catch (cause) {
    if (target === key() && turn === displayEpoch) {
      const message = handlePageError(cause)
      if (target === key()) reportError.value = message
    }
  } finally {
    if (target === key()) auxiliaryBusy.value = false
  }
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
    if (post.value.author_id !== session.user?.id) choices.push({ label: interaction.value?.author_followed ? '取消关注' : '关注作者', action: () => detail.follow() })
  }
  if (post.value.author_id === session.user?.id) {
    if (!post.value.admin_author_only || post.value.audience !== 'author_only') choices.push({ label: post.value.audience === 'author_only' ? '恢复公开' : '设为仅自己可见', action: changeAudience })
    choices.push({ label: '编辑', action: () => navigate(`/pages/community/edit?school=${encodeURIComponent(props.school)}&id=${encodeURIComponent(props.id)}`) })
    choices.push({ label: '删除', action: remove })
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
async function openReport(comment?: Comment) {
  if (!visible || auxiliaryBusy.value || !post.value) return
  if (comment && (!session.user?.id || comment.author_id === session.user.id)) return
  const target = key(), turn = displayEpoch
  if (reporting.value && reportCommentId.value !== comment?.id) cancelReport()
  reportCommentId.value = comment?.id
  reporting.value = true
  await nextTick()
  if (target === key() && turn === displayEpoch && visible) uni.pageScrollTo({ selector: pageScrollSelector('#post-report-form'), duration: 200 })
}
function cancelReport() {
  reporting.value = false
  reportCommentId.value = undefined
  reportCategory.value = undefined
  reason.value = ''
  reportError.value = ''
}
defineExpose({
  show: () => { contentClock.start(); visible = true; return load() },
  hide: () => { contentClock.stop(); closeEditor(); visible = false; displayEpoch++; keyboardHeight.value = 0; menuBusy.value = false; cancelReport(); detail.hide(); hideMenu(); phone.value?.close() },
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
          <button class="author-home-button lj-button--plain" :disabled="!post.author_id" :aria-label="`进入${post.author_name || '作者'}的个人主页`" @tap.stop="openUserHome(post.author_id)"><AuthorAvatar :source="post.author_avatar_url" :author="post.author_id" :version="post.author_avatar_version" /></button>
          <button class="post-byline author-home-button lj-button--plain" :disabled="!post.author_id" @tap.stop="openUserHome(post.author_id)">
            <view class="post-author-heading">
              <text class="post-author-name">{{ post.author_name || '校园成员' }}</text>
              <VerificationBadges :badges="post.verification_badges" />
            </view>
            <text class="post-date muted" :aria-label="`发布于${formatContentTimestamp(post.display_published_at)}`">{{ formatContentTime(post.display_published_at, new Date(now)) }}</text>
          </button>
          <button class="post-more-button mini-button lj-button--plain" size="mini" aria-label="更多操作" :disabled="busy || auxiliaryBusy" @tap="openMore"><text aria-hidden="true">⋯</text></button>
        </view>
        <view v-if="post.title" class="heading"><EmojiText :text="post.title" :segments="post.title_segments" /></view>
        <text v-if="post.visibility !== 'visible'" class="muted">状态：{{ postVisibilityLabel(post.visibility) }}</text>
        <view class="body" @longpress="longPressBody"><EmojiText :text="post.content" :segments="post.content_segments" /></view>
        <PostGallery :school="props.school" :sources="post.images" />
        <view class="row"><text v-for="tag in post.tags" :key="tag" class="tag">#{{ tag }}</text></view>
        <text v-if="post.admin_author_only" class="muted">管理员已限制公开</text>
        <text v-if="post.audience === 'author_only'" class="muted">🔒 仅自己可见 · 其他用户不可见，平台仍可按权限审核。</text>
        <text v-if="post.author_id === session.user?.id && postAuditLabel(post.audit_status)" class="muted">{{ postAuditLabel(post.audit_status) }}</text>
        <text v-if="!canInteract" class="muted">当前帖子或账号状态不支持互动，请刷新核对。</text>
      </view>
      <view v-if="reporting" id="post-report-form" class="card">
        <text class="title">{{ reportCommentId ? '举报评论' : '举报动态' }}</text>
        <text v-if="reportError" class="error">{{ reportError }}</text>
        <picker v-if="reportCommentId" :range="reportReasons" range-key="label" :value="reportCategory ?? 0" :disabled="auxiliaryBusy" @change="reportCategory = Number($event.detail.value)">
          <view class="input lj-field">{{ reportReasons[reportCategory ?? -1]?.label ?? '请选择举报原因' }}</view>
        </picker>
        <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="reason" :placeholder="reportCommentId && reportReasons[reportCategory ?? -1]?.value !== 'other' ? '补充说明（选填）' : '请填写举报说明'" maxlength="500" :disabled="auxiliaryBusy" /></view>
        <view class="row">
          <button class="mini-button lj-button--plain" size="mini" :disabled="busy || auxiliaryBusy" @tap="report">提交举报</button>
          <button class="mini-button lj-button--plain" size="mini" :disabled="auxiliaryBusy" @tap="cancelReport">取消</button>
        </view>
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
          <CommentItem v-if="thread.root" :item="commentWithLike(thread.root)" :user-id="session.user?.id" :busy="busy" :can-interact="canInteract" :highlighted="targetComment === thread.root.id" @reply="focusComment" @copy="longPressComment" @remove="detail.removeComment" :preference-busy="preferencePending.includes(`comment:${thread.root.id}`)" :uncertain="preferenceUnconfirmed.includes(`comment:${thread.root.id}`)" @dislike="item => detail.preference('comment', item.id, true)" @restore="id => detail.restorePreference('comment', id)" @context="viewConversation" :like-busy="commentLikePending.has(thread.root.id)" @like="toggleCommentLike" @report="openReport" />
          <text v-else class="muted unavailable-root">原评论已不可用</text>
          <view class="thread-replies">
            <CommentItem v-for="item in thread.view.items" :key="item.id" :item="commentWithLike(item)" :user-id="session.user?.id" :busy="busy" :can-interact="canInteract" :highlighted="targetComment === item.id" @reply="focusComment" @copy="longPressComment" @remove="detail.removeComment" :preference-busy="preferencePending.includes(`comment:${item.id}`)" :uncertain="preferenceUnconfirmed.includes(`comment:${item.id}`)" @dislike="item => detail.preference('comment', item.id, true)" @restore="id => detail.restorePreference('comment', id)" @context="viewConversation" :like-busy="commentLikePending.has(item.id)" @like="toggleCommentLike" @report="openReport" />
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
      <view v-if="!editorOpen && !keyboardHeight" class="post-actions">
        <button class="write-comment action-button lj-button--plain" :class="{ 'write-comment--disabled': busy || !canInteract }" :disabled="busy || !canInteract" aria-label="写评论" @tap="focusComment()"><AppIcon name="posts" :size="34" /><text class="write-comment-label">写下你的评论…</text></button>
        <PostActions mode="detail" :like-count="post.like_count" :comment-count="post.comment_count" :liked="!!interaction?.liked" :busy="operation === 'reaction'" :can-like="!busy && canInteract" :can-share="canShare" @like="detail.react('like')" @comment="scrollComments()" />
      </view>
      <CommentComposer ref="composer" :key="key()" v-model="content" :open="editorOpen" :school="props.school" :replying="!!parent" :disabled="busy || !canInteract" :submit-disabled="commentUnconfirmed || !!(parent && !replyValid)" :submitting="operation === 'comment'" :placeholder="parent ? `回复 @${parent.authorName}` : '友善交流，留下你的评论'" :message="!!error || commentUnconfirmed" :unconfirmed="commentUnconfirmed" @keyboard-height="keyboardHeight = $event" @submit="submitComment" @close="closeEditor">
        <template #context><view v-if="parent" class="editor-quote"><text>回复 @{{ parent.authorName }} · </text><EmojiText :text="parent.excerpt" :segments="parent.excerptSegments" /></view><button class="mini-button lj-button--plain" size="mini" :disabled="busy" @tap="detail.cancelReply()">取消回复</button></template>
        <template #message><text v-if="error && !commentUnconfirmed" class="error" role="alert">{{ error }}</text><view v-if="commentUnconfirmed" class="composer-unconfirmed"><text class="error" role="alert">{{ error || '发送结果待核对，暂不能重发。' }}</text><text class="muted">刷新后的空列表也可能是待审核，不能证明发送失败。</text><button class="mini-button lj-button--plain" size="mini" :disabled="busy" @tap="detail.resume()">刷新评论核对结果</button></view></template>
      </CommentComposer>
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
.detail-page { padding-bottom: calc(76px + env(safe-area-inset-bottom)); }
.post-actions { position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; display: flex; align-items: center; gap: 6px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid #e7edeb; box-shadow: 0 -5px 18px rgba(40, 63, 50, .06); }
.post-actions .action-button { display: flex; align-items: center; justify-content: center; gap: 4rpx; min-height: 44px; min-width: 44px; padding: 0 8rpx; margin: 0; background: transparent; font-size: 14px; line-height: 20px; border: 0; }
.post-actions .action-button::after { border: 0; }
.post-actions .write-comment { min-width: 0; flex: 1; justify-content: flex-start; gap: 8px; padding: 0 12px; border-radius: 22px; background: #f1f5f3; color: #84918b; text-align: left; }
.post-actions .write-comment .write-comment-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
