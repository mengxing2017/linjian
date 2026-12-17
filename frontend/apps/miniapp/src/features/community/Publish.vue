<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import EmojiEditor from '../../shared/emoji/EmojiEditor.vue'
import AppIcon from '../../shared/AppIcon.vue'
import { DRAFT_CONTENT_LIMIT, draftWithinLimits } from './draft-limits'
import { invalidatePost } from './post-invalidations'
import { postDraftKey } from './post-draft'
import { communityApi, homeMenuApi, normalizePostContent, type HomeMenuTag, type Post } from './api'
import { schoolContext, requireSchool, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import { keepDraftImages } from '../media/files'
import { uuid } from '../operations/policy'
import ImageUploads from '../media/ImageUploads.vue'
import { usePage, confirm, handlePageError } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'
import { onUnmounted } from 'vue'
import { createPublishExit } from './publish-exit'
import { leavePublish, finishPublish } from '../../app/navigation'
import { clearReturnTarget } from '../identity/return-target'
import PublishTagPicker from './PublishTagPicker.vue'
import { emptyPublishTags, matchPublishTags, restorePublishTags, publishTagNames, publishTagInput, publishTagDraft, type PublishTags } from './publish-tags'
const props = defineProps<{ id?: string; school?: string }>()
const emojiEditor = ref<InstanceType<typeof EmojiEditor>>()
const imageUploads = ref<InstanceType<typeof ImageUploads>>()
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const ensurePhone = () => phone.value?.ensure() ?? Promise.resolve(false)
const titleExpanded = ref(false)
const titleFocus = ref(false)
const keyboardHeight = ref(0)
const title = ref(''),
  content = ref(''),
  tags = ref(emptyPublishTags()),
  images = ref<string[]>([]),
  revision = ref<number>(),
  loaded = ref(''),
  message = ref(''),
  candidates = ref<HomeMenuTag[]>([])
const audience = ref<'public' | 'author_only'>('public')
const originalTags = ref<string[]>([])
const pickerOpen = ref(false)
const tagConfirmationRequired = ref(false)
let pickerScope = ''
const tagNames = computed(() => publishTagNames(tags.value))
const uploading = ref(false)
const pendingImages = ref(0)
const submissionUnconfirmed = ref(false)
const editorActive = ref(false)
let displayEpoch = 0
let submissionTurn = 0
let draftVersion = 0
let savedDraft: { key: string; scope: string; version: number } | undefined
watch([audience, title, content, tags, tagConfirmationRequired, images, pendingImages, submissionUnconfirmed], () => { draftVersion++ }, { flush: 'sync' })
const submitting = ref(false)
let visible = false
let draftScope: { key: string; school: string; account: string; scope: string } | undefined
const { busy, error, run } = usePage(() => {
  draftScope = undefined
  submissionUnconfirmed.value = false
  audience.value = 'public'
  title.value = ''
  titleExpanded.value = false
  titleFocus.value = false
  keyboardHeight.value = 0
  content.value = ''
  tags.value = emptyPublishTags()
  originalTags.value = []
  pickerOpen.value = false
  tagConfirmationRequired.value = false
  images.value = []
  revision.value = undefined
  loaded.value = ''
  message.value = ''
  candidates.value = []
  leaseMessage.value = ''
})
const draftKey = () => postDraftKey(session.user?.id, schoolContext.id, props.id)
const draftId = ref(uuid())
const leaseMessage = ref('')
function renewDraftImages() {
  if (!draftScope || !images.value.length) return
  const scope = scopeKey(), version = draftVersion
  const current = () => scope === scopeKey() && version === draftVersion
  void keepDraftImages(draftScope.school, draftId.value, images.value).catch(() => {
    if (current()) leaseMessage.value = '图片保存失败，请稍后重试。'
  })
}
function saveDraft(renewImages = false) {
  if (!draftScope || draftScope.scope !== scopeKey() || draftScope.account !== session.user?.id) return false
  if (!session.user || !schoolContext.id) return false
  if (savedDraft?.key === draftScope.key && savedDraft.scope === scopeKey() && savedDraft.version === draftVersion) {
    if (renewImages) renewDraftImages()
    return true
  }
  if (!draftWithinLimits(title.value, content.value)) {
    uni.showToast({ title: '草稿过长，请缩减至标题200字、正文20000字后保存', icon: 'none' })
    return false
  }
  try {
    if (!submissionUnconfirmed.value && !title.value.trim() && !content.value.trim() && !tagNames.value.length && !tags.value.unresolved.length && !images.value.length) {
      uni.removeStorageSync(draftScope.key)
      savedDraft = { key: draftScope.key, scope: scopeKey(), version: draftVersion }
      return true
    }
    uni.setStorageSync(draftScope.key, {
      audience: audience.value,
      title: title.value,
      content: content.value,
      ...publishTagDraft(tags.value),
      tags_need_confirmation: tagConfirmationRequired.value,
      image_asset_ids: images.value,
      revision: revision.value,
      draft_id: draftId.value,
      submission_unconfirmed: submissionUnconfirmed.value,
    })
  } catch {
    uni.showToast({ title: '草稿保存失败，请勿退出', icon: 'none' })
    return false
  }
  savedDraft = { key: draftScope.key, scope: scopeKey(), version: draftVersion }
  renewDraftImages()
  return true
}
function clearDraft() {
  if (draftScope?.scope === scopeKey()) uni.removeStorageSync(draftScope.key)
  audience.value = 'public'
  submissionUnconfirmed.value = false
  title.value = ''
  titleExpanded.value = false
  content.value = ''
  tags.value = emptyPublishTags()
  pickerOpen.value = false
  tagConfirmationRequired.value = false
  images.value = []
}
const exit = createPublishExit({
  snapshot: () => draftVersion,
  save: saveDraft,
  discard: clearDraft,
  busy: () => busy.value || uploading.value || submitting.value,
  scope: scopeKey,
  leave: () => props.id ? uni.navigateBack({ delta: 1 }) : leavePublish(),
})
const stop = onScopeChange(() => {
  submissionTurn++
  submitting.value = false
  emojiEditor.value?.close()
  loaded.value = ''
  loading = undefined
  pickerOpen.value = false
})
onUnmounted(() => { stop(); visible = false; editorActive.value = false; displayEpoch++; submissionTurn++ })
function loadData() {
  return (async () => {
    if (!(await requireSchool(props.school))) return false
    const key = scopeKey()
    if (loaded.value === key) return true
    if (!session.user) return false
    draftScope = { key: draftKey(), school: schoolContext.id, account: session.user.id, scope: key }
    const menu = await homeMenuApi.public(schoolContext.id)
    if (key !== scopeKey()) return false
    candidates.value = menu.tags
    let post: Post | undefined
    if (props.id) post = await communityApi.post(schoolContext.id, props.id)
    if (key !== scopeKey()) return false
    if (post) {
      if (post.author_id !== session.user?.id) throw new Error('只能编辑自己的动态')
      audience.value = post.audience ?? 'public'
      title.value = post.title
      titleExpanded.value = !!post.title
      content.value = post.content
      originalTags.value = [...post.tags]
      tags.value = matchPublishTags(post.tags, candidates.value, originalTags.value)
      images.value = [...post.image_asset_ids]
      revision.value = post.revision
    }
    exit.checkpoint()
    const draft: unknown = uni.getStorageSync(draftKey())
    if (
      draft &&
      typeof draft === 'object' &&
      (await confirm('发现当前账号在本校的草稿，是否恢复？'))
    ) {
      if (key !== scopeKey()) return false
      const v = draft as Record<string, unknown>
      submissionUnconfirmed.value = v.submission_unconfirmed === true
      if (v.audience !== undefined && v.audience !== 'public' && v.audience !== 'author_only') {
        draftScope = undefined
        throw new Error('草稿无法恢复，原草稿已保留')
      }
      audience.value = post ? post.audience ?? 'public' : v.audience === 'author_only' ? 'author_only' : 'public'
      let restoredTags: PublishTags
      try { restoredTags = restorePublishTags(v, candidates.value, originalTags.value) }
      catch (cause) { draftScope = undefined; throw cause }
      if (typeof v.draft_id === 'string') draftId.value = v.draft_id
      title.value = typeof v.title === 'string' ? v.title : ''
      titleExpanded.value = !!title.value
      content.value = typeof v.content === 'string' ? v.content : ''
      tags.value = restoredTags
      tagConfirmationRequired.value = v.tags_need_confirmation === true
      images.value = Array.isArray(v.image_asset_ids)
        ? v.image_asset_ids.filter(
            (x): x is string =>
              typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x),
          )
        : []
      // An edit draft must still refer to the current revision. Conflicts require a fresh read.
      if (post && v.revision !== post.revision) {
        images.value = [...post.image_asset_ids]
        throw new Error('帖子已更新，请核对恢复的正文后再提交')
      }
    }
    if (images.value.length) {
      try { await keepDraftImages(schoolContext.id, draftId.value, images.value) }
      catch { leaseMessage.value = '部分草稿图片已失效，请移除失效图片并重新上传。' }
    }
    if (key !== scopeKey()) return false
    loaded.value = key
    if (!props.id) clearReturnTarget()
    return true
  })()
}
let loading: Promise<boolean> | undefined
function ensureLoaded() {
  if (loaded.value && loaded.value === scopeKey()) return Promise.resolve(true)
  if (!loading) {
    const operation = loadData().finally(() => { if (loading === operation) loading = undefined })
    loading = operation
  }
  return loading
}
function load() {
  visible = true
  editorActive.value = true
  return run(async () => {
    await ensureLoaded()
  })
}

function openTags() {
  if (busy.value || submitting.value || uploading.value) return
  titleFocus.value = false
  emojiEditor.value?.close()
  uni.hideKeyboard()
  pickerScope = scopeKey()
  pickerOpen.value = true
}
function confirmTags(value: PublishTags) {
  if (!pickerOpen.value || pickerScope !== scopeKey() || busy.value || submitting.value) return
  tags.value = value
  tagConfirmationRequired.value = false
  pickerOpen.value = false
}
function cancel() {
  if (pickerOpen.value) pickerOpen.value = false
  else if (!busy.value && !uploading.value && !submitting.value && exit.saveOnHide()) {
    void (props.id ? uni.navigateBack({ delta: 1 }) : leavePublish())
  }
}
async function openTitle() {
  if (busy.value || submitting.value || pickerOpen.value) return
  emojiEditor.value?.close()
  titleExpanded.value = true
  titleFocus.value = false
  await nextTick()
  if (visible && !busy.value && !submitting.value && !pickerOpen.value) titleFocus.value = true
}
function inputTitle(event: unknown) {
  const value = (event as { detail: { value: string } }).detail.value
  title.value = value
  return title.value
}

async function submit(value: string) {
  if (busy.value || submitting.value || uploading.value || pickerOpen.value || submissionUnconfirmed.value) {
    uni.showToast({ title: '正在处理，请稍候', icon: 'none' })
    return
  }
  submitting.value = true
  const turn = ++submissionTurn
  content.value = value
  error.value = ''
  const submissionScope = scopeKey(), account = session.user?.id, targetId = props.id, epoch = displayEpoch
  const current = () => submissionScope === scopeKey() && account === session.user?.id && targetId === props.id
  let requested = false
  let committed = false
  try {
    if (!(await ensureLoaded())) throw new Error('请先加载绑定学校与编辑页面')
    if (!current() || epoch !== displayEpoch || !visible) return
    const normalized = normalizePostContent({ title: title.value, content: value })
    const s = schoolContext.id,
      draft = draftKey()
    if (!saveDraft()) return
    if (tagConfirmationRequired.value) throw new Error('标签配置已变化，请打开标签面板确认后提交')
    const tagInput = publishTagInput(tags.value)
    if (pendingImages.value) throw new Error('还有未上传的图片，请重试或移除后再发布；正文已保存')
    const input = {
        ...normalized,
        audience: audience.value,
        image_asset_ids: [...images.value],
        ...tagInput,
      }
    const editRevision = revision.value, version = draftVersion
    if (targetId && !editRevision) throw new Error('请重新加载帖子后编辑')
    if (!await ensurePhone() || !current() || epoch !== displayEpoch || !visible || version !== draftVersion) return
    submissionUnconfirmed.value = true
    if (!saveDraft()) { submissionUnconfirmed.value = false; return }
    const submittedVersion = draftVersion
    requested = true
    const result = targetId
      ? await communityApi.update(s, targetId, { ...input, revision: editRevision! })
      : await communityApi.create(s, input)
    committed = true
    if (!current()) return
    invalidatePost(`${scopeKey()}:${session.user?.id ?? ''}`, s, result.id, true)
    if (epoch !== displayEpoch || submittedVersion !== draftVersion) return
    uni.removeStorageSync(draft)
    submissionUnconfirmed.value = false
    message.value = result.audit_status === 'approved' ? (targetId ? '保存成功' : '发布成功') : '已提交，等待审核'
    audience.value = 'public'
    title.value = ''
    titleExpanded.value = false
    content.value = ''
    tags.value = emptyPublishTags()
    images.value = []
    revision.value = result.revision
    exit.checkpoint()
    if (!visible) return
    uni.showToast({ title: message.value, icon: 'none' })
    emojiEditor.value?.close()
    try {
      if (targetId) await uni.redirectTo({ url: `/pages/index/detail?school=${s}&id=${result.id}` })
      else await finishPublish(s, result.id)
    } catch { if (current()) uni.showToast({ title: '提交成功，页面暂时无法打开', icon: 'none' }) }
  } catch (e) {
    if (!current() || epoch !== displayEpoch) return
    if (committed) {
      submissionUnconfirmed.value = true
      uni.showToast({ title: '提交成功', icon: 'none' })
      return
    }
    const status = e && typeof e === 'object' && 'status' in e ? Number(e.status) : undefined
    const uncertain = requested && !committed && ((status === undefined && !(e && typeof e === 'object' && 'code' in e)) || status === 0 || (status !== undefined && status >= 500))
    submissionUnconfirmed.value = uncertain
    if (requested) saveDraft()
    if (visible && e && typeof e === 'object' && 'code' in e && e.code === 'phone_verification_required') void phone.value?.open()
    const failureMessage = uncertain ? '网络连接异常，请稍后再试' : handlePageError(e)
    if (e && typeof e === 'object' && 'code' in e && e.code === 'validation' && failureMessage.includes('标签')) {
      try {
        const menu = await homeMenuApi.public(schoolContext.id)
        if (submissionScope !== scopeKey()) return
        candidates.value = menu.tags
        tags.value = restorePublishTags(publishTagDraft(tags.value), menu.tags, originalTags.value)
        tagConfirmationRequired.value = true
      } catch {
        if (!current()) return
      }
    }
    if (current() && epoch === displayEpoch && visible) uni.showToast({ title: failureMessage.slice(0, 30), icon: 'none' })
  } finally {
    if (turn === submissionTurn) submitting.value = false
  }
}
// Scope changes clear in-memory fields; drafts are explicitly saved under account + school.
defineExpose({ show: load, hide: () => { emojiEditor.value?.close(); editorActive.value = false; displayEpoch++; visible = false; pickerOpen.value = false; exit.saveOnHide(); phone.value?.close() }, cancel })
</script>
<template>
  <view class="publish-page" :style="{ paddingBottom: `calc(${keyboardHeight + 100}px + env(safe-area-inset-bottom))` }">
    <text class="publish-school">{{ schoolContext.school?.name }}</text>
    <text v-if="audience === 'author_only'" class="publish-private-note">本次编辑保留原私密状态</text>
    <PageStatus :busy="busy" :error="error" @retry="load" />
    <EmojiEditor ref="emojiEditor" :key="`${scopeKey()}:${session.user?.id}:${schoolContext.id}:${props.id ?? 'new'}`" v-model="content" mode="post" post-canvas :submit-label="props.id ? '保存' : '发布'" :active="editorActive" :school="schoolContext.id" :limit="DRAFT_CONTENT_LIMIT" :disabled="busy || submitting || pickerOpen || !loaded || !!error" :submitting="submitting" :submit-disabled="uploading || pendingImages > 0 || submissionUnconfirmed" placeholder="分享此刻的想法，或说说你想问的事……" @keyboard-height="keyboardHeight = $event" @submit="submit">
      <template #before-input>
        <input v-if="titleExpanded" class="publish-title" placeholder-class="lj-placeholder" :value="title" :focus="titleFocus" :disabled="busy || submitting || pickerOpen" :maxlength="-1" :cursor-spacing="80" placeholder="标题（选填，最多 200 字）" aria-label="动态标题" @input="inputTitle" @blur="titleFocus = false" />
        <view><text class="lj-required-label">正文<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      </template>
      <template #after-input>
        <ImageUploads ref="imageUploads" v-model="images" purpose="post_image" asset-ids composer :before-upload="ensurePhone" :disabled="busy || submitting || pickerOpen || !loaded || !!error" @busy="uploading = $event" @pending="pendingImages = $event" />
        <view v-if="tagNames.length" class="publish-tags"><text v-for="name in tagNames.slice(0, 2)" :key="name" class="publish-tag"># {{ name }}</text><text v-if="tagNames.length > 2" class="publish-tag">+{{ tagNames.length - 2 }}</text></view>
        <text v-if="tags.unresolved.length || tagConfirmationRequired" class="publish-inline-error">请打开标签重新确认</text>
        <text v-if="leaseMessage" class="publish-inline-error">{{ leaseMessage }}</text>
      </template>
      <template #tools>
        <view class="publish-tools">
        <button class="publish-tool" :class="{ 'publish-tool--disabled': busy || submitting || pickerOpen || !imageUploads?.canChoose }" :disabled="busy || submitting || pickerOpen || !imageUploads?.canChoose" aria-label="添加图片" @tap="imageUploads?.choose()"><AppIcon name="camera" :size="40" /><text>图片{{ imageUploads?.count ? ` ${imageUploads.count}/9` : '' }}</text></button>
        <button class="publish-tool" :class="{ 'publish-tool--disabled': busy || submitting || uploading || pickerOpen || !loaded || !!error || (!candidates.length && !tagNames.length && !tags.unresolved.length && !tagConfirmationRequired) }" :disabled="busy || submitting || uploading || pickerOpen || !loaded || !!error || (!candidates.length && !tagNames.length && !tags.unresolved.length && !tagConfirmationRequired)" aria-label="选择标签" @tap="openTags"><text class="publish-tool-symbol" aria-hidden="true">#</text><text>标签</text></button>
        <button class="publish-tool" :class="{ 'publish-tool--disabled': busy || submitting || pickerOpen || !loaded || !!error }" :disabled="busy || submitting || pickerOpen || !loaded || !!error" aria-label="添加标题" @tap="openTitle"><text class="publish-tool-symbol" aria-hidden="true">T</text><text>标题</text></button>
        </view>
      </template>
    </EmojiEditor>
    <PhoneBindingPanel ref="phone" />
    <PublishTagPicker :open="pickerOpen" :candidates="candidates" :selection="tags" :disabled="busy || submitting" @close="pickerOpen = false" @confirm="confirmTags" />
  </view>
</template>
<style scoped>
.publish-page { box-sizing: border-box; min-height: 100vh; padding: 20px 16px 100px; background: #fff; }
.publish-school { display: block; margin-bottom: 22px; color: #777b8c; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.publish-private-note { display: block; margin-bottom: 12px; color: #777b8c; font-size: 12px; }
.publish-title { box-sizing: border-box; width: 100%; height: 48px; margin-bottom: 14px; padding: 0 0 12px; border: 0; border-bottom: 1px solid #eeeef3; border-radius: 0; background: transparent; font-size: 18px; font-weight: 500; }
.publish-tools { display: flex; align-items: center; gap: 4px; }
.publish-tool { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 3px; min-width: 50px; min-height: 48px; margin: 0; padding: 3px 6px; border: 0; border-radius: 8px; background: transparent; color: #696a7d; font-size: 11px; line-height: 16px; }
.publish-tool::after { border: 0; }
.publish-tool-symbol { display: block; height: 20px; font-size: 21px; line-height: 20px; }
.publish-tools .publish-tool--disabled { background: transparent; opacity: .45; }
.publish-tags { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
.publish-tag { max-width: 100%; padding: 6px 9px; border-radius: 6px; background: #f4f1fa; color: #73688e; font-size: 12px; overflow-wrap: anywhere; }
.publish-inline-error { display: block; margin-top: 12px; color: #b54a4a; font-size: 13px; line-height: 1.6; }
</style>
