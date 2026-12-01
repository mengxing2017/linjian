<script setup lang="ts">
import PageWindow from '../../shared/PageWindow.vue'
import AppIcon from '../../shared/AppIcon.vue'
import { onUnmounted, ref, watch, nextTick } from 'vue'
import { recordPage } from '../statistics/activity'
import { postVisibilityLabel } from './post-status'
import { communityApi, type Comment } from './api'
import { requireSchool, scopeKey, onScopeChange } from '../school-context/context'
import { session, restoreSession } from '../identity/session'
import { saveReturnTarget, validPostTarget } from '../identity/return-target'
import { confirm, navigate, handlePageError } from '../../shared/use-page'
import { createPostDetail } from './use-post-detail'
import { postShare, formatPostCount } from './sharing'
import { invalidatePost, invalidatedPosts, clearPostInvalidations } from './post-invalidations'
import PostGallery from '../media/PostGallery.vue'
import PageStatus from '../../shared/PageStatus.vue'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'

const props = defineProps<{ id: string; school: string; intent?: string }>()
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const invalidationScope = () => `${scopeKey()}:${session.user?.id ?? ''}`
const key = () => `${invalidationScope()}:${props.school}:${props.id}`
const notify = (title: string) => uni.showToast({ title, icon: 'none' })
const detail = createPostDetail({
  api: communityApi, school: () => props.school, id: () => props.id, key,
  scope: invalidationScope,
  invalidate: kind => invalidatePost(invalidationScope(), props.school, props.id, false, kind === 'follow' ? post.value?.author_id ?? undefined : undefined),
  failure: cause => {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required') void phone.value?.open()
    return handlePageError(cause)
  }, notify, confirm,
  beforePublicAction: () => phone.value?.ensure() ?? Promise.resolve(false),
})
const { post, interaction, comments, content, parent, error, busy, loadingMore, operation, more, canInteract, canShare, page } = detail
const focused = ref(false)
const editorOpen = ref(false)
const keyboardHeight = ref(0)
let commentsLocated = false
const native = (globalThis as { wx?: { enableAlertBeforeUnload?: (options: { message: string }) => void; disableAlertBeforeUnload?: () => void } }).wx
function keyboardChanged(result: { height: number }) { if (visible) keyboardHeight.value = result.height }
uni.onKeyboardHeightChange?.(keyboardChanged)
watch(content, draft => {
  if (draft.trim()) native?.enableAlertBeforeUnload?.({ message: '评论尚未发送，离开将丢失草稿' })
  else native?.disableAlertBeforeUnload?.()
})
const reason = ref('')
const reporting = ref(false)
const reportError = ref('')
const menuBusy = ref(false)
const auxiliaryBusy = ref(false)
let visible = false
let displayEpoch = 0
let contentVersion = 0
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
  reason.value = ''
  reporting.value = false
  reportError.value = ''
  menuBusy.value = false
  focused.value = false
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
  uni.offKeyboardHeightChange?.(keyboardChanged)
  native?.disableAlertBeforeUnload?.()
})
async function prepare() {
  const school = props.school
  const id = props.id
  if (!validPostTarget(school, id)) throw new Error('帖子链接无效')
  await restoreSession()
  if (school !== props.school || id !== props.id || !visible) return false
  if (!session.user?.bound_school_id) {
    saveReturnTarget(school, id)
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
    const dirty = invalidatedPosts(invalidationScope(), props.school).find(item => item.id === props.id)
    const reload = full || !post.value || (dirty?.content && dirty.contentVersion > contentVersion)
    if (reload) await detail.load()
    else await detail.resume()
    if (turn !== displayEpoch || target !== key() || !visible) return
    if (!error.value && post.value && props.intent === 'comments' && !commentsLocated) {
      await nextTick()
      if (turn !== displayEpoch || target !== key() || !visible) return
      scrollComments(() => { if (turn === displayEpoch && target === key() && visible) commentsLocated = true })
    }
    if (!error.value && post.value && reload) {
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
  if (!await phone.value?.ensure() || target !== key() || !visible || !canInteract.value) return
  if (item) detail.reply(item)
  focused.value = false
  editorOpen.value = true
  await nextTick()
  if (target === key() && visible && canInteract.value) focused.value = true
}
function scrollComments(success?: () => void) {
  uni.pageScrollTo({ selector: '#post-comments', duration: 200, success })
}
function closeEditor() {
  focused.value = false
  editorOpen.value = false
  uni.hideKeyboard?.()
}
async function submitComment() {
  await detail.comment()
  if (!content.value && !error.value) closeEditor()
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
  if (!reason.value.trim()) { reportError.value = '请填写举报原因'; return }
  const target = key()
  const draft = reason.value
  reportError.value = ''
  auxiliaryBusy.value = true
  try {
    await communityApi.report(props.school, props.id, draft)
    if (target !== key()) return
    if (reason.value === draft) { reason.value = ''; reporting.value = false }
    if (visible) notify('已提交举报')
  } catch (cause) { if (target === key()) { const message = handlePageError(cause); if (target === key()) reportError.value = message } } finally {
    if (target === key()) auxiliaryBusy.value = false
  }
}
async function openMore() {
  if (!visible || !post.value || busy.value || auxiliaryBusy.value || menuBusy.value) return
  const target = key()
  const turn = displayEpoch
  const choices: { label: string; action: () => unknown }[] = []
  if (canInteract.value) {
    choices.push({ label: interaction.value?.collected ? '取消收藏' : '收藏', action: () => detail.react('collect') })
    if (post.value.author_id !== session.user?.id) choices.push({ label: interaction.value?.author_followed ? '取消关注' : '关注作者', action: () => detail.follow() })
  }
  if (post.value.author_id === session.user?.id) {
    choices.push({ label: '编辑', action: () => navigate(`/pages/community/edit?school=${encodeURIComponent(props.school)}&id=${encodeURIComponent(props.id)}`) })
    choices.push({ label: '删除', action: remove })
  }
  choices.push({ label: '举报', action: async () => {
    reporting.value = true
    await nextTick()
    if (target === key() && turn === displayEpoch && visible) uni.pageScrollTo({ selector: '#post-report-form', duration: 200 })
  } })
  menuBusy.value = true
  try {
    const choice = await uni.showActionSheet({ itemList: choices.map(item => item.label) })
    if (target !== key() || turn !== displayEpoch || !visible) return
    await choices[choice.tapIndex]?.action()
  } catch {
    return
  } finally { if (target === key() && turn === displayEpoch) menuBusy.value = false }
}
function cancelReport() { reporting.value = false; reason.value = ''; reportError.value = '' }
defineExpose({
  show: () => { visible = true; return load() },
  hide: () => { visible = false; displayEpoch++; focused.value = false; keyboardHeight.value = 0; menuBusy.value = false; cancelReport(); detail.hide(); hideMenu(); phone.value?.close() },
  refresh: () => load(true),
  loadMore: detail.next,
  share: () => postShare(interaction.value, props.school, props.id, canShare.value),
})
</script>
<template>
  <PhoneBindingPanel ref="phone" />
  <view class="page compact-page detail-page">
    <PageStatus :busy="busy" :error="error" @retry="load(true)" />
    <template v-if="post">
      <view class="card">
        <text v-if="post.title" class="heading">{{ post.title }}</text>
        <view class="row spread">
          <text class="muted">{{ post.author_name || '校园成员' }}</text>
          <button class="post-more-button" size="mini" aria-label="更多操作" :disabled="busy || auxiliaryBusy || menuBusy" @tap="openMore"><text aria-hidden="true">⋯</text></button>
        </view>
        <text v-if="post.visibility !== 'visible'" class="muted">状态：{{ postVisibilityLabel(post.visibility) }}</text>
        <text class="body">{{ post.content }}</text>
        <PostGallery :school="props.school" :sources="post.images" />
        <view class="row"><text v-for="tag in post.tags" :key="tag" class="tag">#{{ tag }}</text></view>
        <text class="muted">{{ post.audit_status === 'approved' ? '已通过审核' : post.audit_status === 'pending' ? '待审核' : '未通过审核' }}</text>
        <text v-if="!canInteract" class="muted">当前帖子或账号状态不支持互动，请刷新核对。</text>
      </view>
      <view v-if="reporting" id="post-report-form" class="card">
        <text class="title">举报动态</text>
        <text v-if="reportError" class="error">{{ reportError }}</text>
        <input v-model="reason" class="input" placeholder="请填写举报原因" maxlength="500" :disabled="auxiliaryBusy" />
        <view class="row">
          <button size="mini" :disabled="busy || auxiliaryBusy" @tap="report">提交举报</button>
          <button size="mini" :disabled="auxiliaryBusy" @tap="cancelReport">取消</button>
        </view>
      </view>
      <view id="post-comments" class="card">
        <text class="title">评论 {{ post.comment_count }}</text>
        <view v-if="!comments.length && !busy"><text class="muted">还没有评论，来说两句</text><button size="mini" :disabled="!canInteract" @tap="focusComment()">写评论</button></view>
        <view id="post-comments-anchor" />
        <PageWindow :page="page" :busy="busy || loadingMore" anchor="#post-comments-anchor" @previous="detail.loadComments" />
        <view v-for="item in comments" :key="item.id" class="comment">
          <text>{{ item.author_name }}：{{ item.content }}</text>
          <text v-if="item.parent_id" class="muted">回复评论</text>
          <text v-if="item.audit_status !== 'approved'" class="muted">{{ item.audit_status === 'pending' ? '待审核' : '未通过审核' }}</text>
          <view class="row">
            <button v-if="item.audit_status === 'approved' && item.visibility === 'visible' && !item.deleted" size="mini" :disabled="busy || !canInteract" @tap="focusComment(item)">回复</button>
            <button v-if="item.author_id === session.user?.id" size="mini" :disabled="busy || !canInteract" @tap="detail.removeComment(item)">删除</button>
          </view>
        </view>
        <button v-if="more" :disabled="busy || loadingMore" @tap="detail.next()">{{ page % 3 === 0 ? '下一组评论' : '更多评论' }}</button>
      </view>
      <view v-if="!editorOpen && !keyboardHeight" class="post-actions">
        <button class="write-comment" :disabled="busy || !canInteract" @tap="focusComment()">写评论……</button>
        <button :disabled="busy || !canInteract" :loading="operation === 'reaction'" :aria-label="`${interaction?.liked ? '取消点赞' : '点赞'}，${post.like_count} 个赞`" @tap="detail.react('like')"><AppIcon name="like" :selected="!!interaction?.liked" :size="28" />{{ interaction?.liked ? '已赞' : '赞' }}{{ post.like_count ? ` ${formatPostCount(post.like_count)}` : '' }}</button>
        <button :aria-label="`查看 ${post.comment_count} 条评论`" @tap="scrollComments()"><AppIcon name="comment" :size="28" />评论{{ post.comment_count ? ` ${formatPostCount(post.comment_count)}` : '' }}</button>
        <button v-if="canShare" open-type="share">分享</button><button v-else disabled>暂不可分享</button>
      </view>
      <page-container :show="editorOpen" position="bottom" :round="true" :duration="0" @clickoverlay="closeEditor" @beforeleave="closeEditor">
        <view class="comment-editor" :style="{ paddingBottom: keyboardHeight ? `${keyboardHeight}px` : 'env(safe-area-inset-bottom)' }">
          <view class="row spread"><text class="title">写评论</text><button size="mini" :disabled="operation === 'comment'" @tap="closeEditor">收起</button></view>
          <text v-if="parent" class="muted" @tap="operation !== 'comment' && (parent = undefined)">正在回复 {{ parent.authorName }}，点击取消</text>
          <text v-if="error" class="error" role="alert">{{ error }}</text>
          <textarea id="post-comment-input" v-model="content" :focus="focused" :adjust-position="false" :disabled="busy || !canInteract" class="input" maxlength="2000" placeholder="友善交流，留下你的评论" @blur="focused = false" />
          <view class="row spread"><text class="muted">{{ [...content].length }}/2000</text><button class="primary" :disabled="busy || !canInteract || !content.trim()" :loading="operation === 'comment'" @tap="submitComment">{{ operation === 'comment' ? '发送中…' : '发送' }}</button></view>
        </view>
      </page-container>
    </template>
  </view>
</template>
<style scoped>
.detail-page { padding-bottom: calc(96px + env(safe-area-inset-bottom)); }
.post-actions { position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; display: flex; align-items: center; gap: 8rpx; padding: 12rpx 16rpx calc(12rpx + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid #e5e7eb; }
.post-actions button { display: flex; align-items: center; justify-content: center; gap: 4rpx; min-height: 44px; min-width: 44px; padding: 0 8rpx; margin: 0; background: transparent; font-size: var(--linjian-font-caption); line-height: 1.4; }
.post-actions button::after { border: 0; }
.post-actions .write-comment { flex: 1; background: #f3f4f6; }
.comment-editor { padding: 24rpx; background: #fff; max-height: 100vh; box-sizing: border-box; overflow-y: auto; }
.comment-editor textarea { width: 100%; min-height: 160rpx; box-sizing: border-box; margin: 16rpx 0; }
.detail-page button[size='mini'] { min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; justify-content: center; line-height: 1.4; }
.detail-page button.post-more-button { width: 44px; height: 44px; padding: 0; background: transparent; color: #6b7280; font-size: 40rpx; }
.post-more-button::after { border: none; }
.detail-page .row { gap: 8rpx; }
.detail-page .comment { font-size: var(--linjian-font-body); }
</style>
