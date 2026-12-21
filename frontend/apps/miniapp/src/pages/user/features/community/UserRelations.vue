<script setup lang="ts">
import { ref, shallowRef, onUnmounted, watch } from 'vue'
import { communityApi, type UserRelation } from '../../../../features/community/api'
import { session } from '../../../../features/identity/session'
import { schoolContext, scopeKey, requireSchool, onScopeChange } from '../../../../features/school-context/context'
import { handlePageError, confirm } from '../../../../shared/use-page'
import { validCommunityUserId, openUserHome } from '../../../../features/community/user-home-navigation'
import { useCancelledHomeScope } from './use-cancelled-home-scope'
import { setUserFollow } from './user-follow'
import { invalidateFollow } from '../../../../features/community/post-invalidations'
import CommunityUserAvatar from '../../../../features/community/CommunityUserAvatar.vue'
import SelectionTabs from '../shared/SelectionTabs.vue'
import SearchControls from '../../../../shared/SearchControls.vue'
import PageStatus from '../../../../shared/PageStatus.vue'
import PageWindow from '../../../../shared/PageWindow.vue'
import { mergePageWindow } from '../../../../shared/page-window'

const props = defineProps<{ school: string; user: string; initial?: string; cancelled?: boolean }>()
const cancelledHome = useCancelledHomeScope(() => props.school)
const kind = ref<'following' | 'followers'>(props.initial === 'followers' ? 'followers' : 'following')
const tabs = [{ id: 'following', label: '关注' }, { id: 'followers', label: '粉丝' }] as const
const rows = shallowRef<UserRelation[]>([])
const search = ref(''), appliedSearch = ref(''), busy = ref(false), error = ref(''), loaded = ref(false)
const page = ref(0), more = ref(false), pending = ref<string[]>([])
const retryPage = ref<number>()
let visible = false, generation = 0
const scope = () => `${scopeKey()}:${session.user?.id ?? ''}`
const key = () => `${scope()}:${props.school}:${props.user}:${kind.value}:${appliedSearch.value}`
function reset() { generation++; rows.value = []; page.value = 0; more.value = false; busy.value = false; error.value = ''; loaded.value = false; pending.value = []; retryPage.value = undefined }
async function load(append = false, target?: number) {
  if (props.cancelled || !visible || busy.value || (append && !more.value)) return
  const turn = generation, active = key(), next = target ?? (append ? page.value + 1 : 1)
  const current = () => visible && turn === generation && active === key()
  busy.value = true; error.value = ''
  try {
    if (!validCommunityUserId(props.user) || props.school !== schoolContext.id || !await requireSchool()) throw new Error('该用户主页暂不可访问')
    if (!current()) return
    const result = await communityApi.userRelations(props.school, props.user, kind.value, next, appliedSearch.value)
    if (!current()) return
    rows.value = mergePageWindow(rows.value, page.value, result.items, next)
    page.value = next; more.value = !!result.page?.has_more; loaded.value = true; retryPage.value = undefined
  } catch (cause) { if (current()) { error.value = handlePageError(cause); retryPage.value = next } }
  finally { if (current()) busy.value = false }
}
function show() { visible = true; reset(); return props.cancelled ? cancelledHome.show() : load() }
function hide() { cancelledHome.reset(); visible = false; generation++; busy.value = false; pending.value = [] }
function select(value: 'following' | 'followers') { if (kind.value !== value) { kind.value = value; reset(); void load() } }
function searchNow() { appliedSearch.value = search.value.trim(); reset(); void load() }
async function follow(item: UserRelation) {
  if (props.cancelled || !visible || !item.can_follow || pending.value.includes(item.id)) return
  const turn = generation, active = key(), school = props.school, writeScope = scope()
  const current = () => visible && turn === generation && active === key()
  pending.value = [...pending.value, item.id]; error.value = ''
  try {
    if (item.following && !await confirm(`取消关注 ${item.nickname}？`)) return
    if (!current()) return
    const value = await setUserFollow(school, item.id, !item.following)
    if (writeScope === scope() && school === schoolContext.id) invalidateFollow(writeScope, school)
    if (!current()) return
    rows.value = rows.value.map(row => row.id === item.id ? { ...row, following: value.viewer.following, followed_by: value.viewer.followed_by, can_follow: value.viewer.can_follow } : row)
    if (props.user === session.user?.id && kind.value === 'following' && !value.viewer.following) { reset(); await load() }
  } catch (cause) { if (current()) error.value = handlePageError(cause) }
  finally { if (current()) pending.value = pending.value.filter(id => id !== item.id) }
}
const stop = onScopeChange(reset)
watch(() => `${props.school}:${props.user}:${props.cancelled}`, () => { cancelledHome.reset(); if (visible) void show(); else reset() })
onUnmounted(() => { hide(); stop() })
defineExpose({ show, hide, refresh: show, loadMore: () => load(true) })
</script>
<template>
  <view class="page compact-page user-relations">
    <SelectionTabs v-if="!cancelled || cancelledHome.available.value" :items="tabs" :model-value="kind" appearance="underline" label="本校关注与粉丝" id-prefix="user-relations" @select="select" />
    <template v-if="cancelled">
      <PageStatus v-if="cancelledHome.loading.value" busy />
      <text v-else class="status">{{ cancelledHome.available.value ? (kind === 'following' ? '还没有关注的人' : '还没有粉丝') : '该用户主页暂不可访问' }}</text>
    </template>
    <template v-else>
      <SearchControls v-model="search" appearance="inline" placeholder="搜索昵称" :maxlength="100" :disabled="busy || pending.length > 0" :show-clear="!!(search || appliedSearch)" @submit="searchNow" @clear="search = ''; searchNow()" />
      <text class="muted relations-scope-note">仅展示本校有效成员</text>
      <PageWindow :page="page" :busy="busy" @previous="target => load(false, target)" />
      <view v-for="item in rows" :key="item.id" class="card relation-row">
        <button class="member-button lj-button--plain" :aria-label="`进入${item.nickname}的个人主页`" @tap="openUserHome(item.id)"><CommunityUserAvatar :source="item.avatar_url" :user="item.id" :size="80" /><text class="nickname">{{ item.nickname }}</text></button>
        <button v-if="item.id !== session.user?.id" class="follow-button lj-button--plain" :class="{ followed: item.following }" :disabled="busy || pending.includes(item.id) || !item.can_follow" @tap="follow(item)">{{ item.following ? (item.followed_by ? '互相关注' : '已关注') : '关注' }}</button>
        <text v-else class="muted">我自己</text>
      </view>
      <PageStatus :busy="busy" :error="error" @retry="load(false, retryPage)" />
      <text v-if="loaded && !busy && !error && !rows.length" class="status">{{ appliedSearch ? '未找到匹配的成员' : kind === 'following' ? '还没有关注的人' : '还没有粉丝' }}</text>
      <button v-if="more" class="load-more lj-button--plain" :disabled="busy" @tap="load(true)">加载更多</button>
    </template>
  </view>
</template>
<style scoped>
.relation-row { display: flex; align-items: center; gap: 20rpx; }
.relations-scope-note { margin-bottom: 16rpx; }
.member-button { display: flex; align-items: center; justify-content: flex-start; gap: 20rpx; flex: 1; min-width: 0; min-height: 44px; margin: 0; padding: 0; background: transparent; border: 0; text-align: left; font-size: 28rpx; }
.nickname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.relation-row .follow-button { flex-shrink: 0; min-height: 44px; min-width: 80px; padding: 0 16rpx; margin: 0; font-size: 24rpx; background: var(--primary, #177d69); color: #fff; border: 0; }
.relation-row .follow-button.followed { background: #eef5ef; color: #177d69; }
.load-more { min-height: 44px; background: transparent; border: 0; font-size: 28rpx; }
.member-button::after, .relation-row .follow-button::after, .load-more::after { border: 0; }
</style>
