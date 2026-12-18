<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { directMessagesApi, type Relationship, type RelationshipKind } from '../../../../features/direct-messages/api'
import { directMessageAvailability } from '../../../../features/direct-messages/availability'
import { communityApi } from '../../../../features/community/api'
import { schoolContext, scopeKey } from '../../../../features/school-context/context'
import { session } from '../../../../features/identity/session'
import { credentials } from '../../../../app/credentials'
import { handlePageError, navigate, confirm } from '../../../../shared/use-page'
import { invalidateFollow } from '../../../../features/community/post-invalidations'
import { openUserHome } from '../../../../features/community/user-home-navigation'
import SelectionTabs from '../shared/SelectionTabs.vue'
import SearchControls from '../../../../shared/SearchControls.vue'
import CommunityUserAvatar from '../../../../features/community/CommunityUserAvatar.vue'
import PageStatus from '../../../../shared/PageStatus.vue'
const props = defineProps<{ initial?: string }>()
const kind = ref<RelationshipKind>(props.initial === 'mutual' ? 'mutual' : props.initial === 'followers' ? 'followers' : 'following')
const tabs = [{ id: 'following', label: '关注' }, { id: 'followers', label: '粉丝' }, { id: 'mutual', label: '互关' }] as const
const rows = ref<Relationship[]>([]), search = ref(''), applied = ref(''), error = ref(''), busy = ref(false), loaded = ref(false), pending = ref('')
const next = ref<string | null>(null)
let visible = false, generation = 0
const scope = () => `${credentials.revision}:${scopeKey()}:${session.user?.id}`
function reset() { generation++; rows.value = []; next.value = null; busy.value = false; loaded.value = false; pending.value = ''; error.value = '' }
async function load(append = false) {
  if (!visible || busy.value || (append && !next.value)) return
  const turn = generation, key = scope(), school = schoolContext.id
  busy.value = true; error.value = ''
  try {
    const result = await directMessagesApi.relationships(school, kind.value, applied.value, append ? next.value ?? undefined : undefined)
    if (!visible || turn !== generation || key !== scope()) return
    rows.value = [...new Map((append ? [...rows.value, ...result.items] : result.items).map(item => [item.id, item])).values()].slice(-60)
    next.value = result.next_cursor; loaded.value = true
  } catch (cause) { if (visible && turn === generation && key === scope()) error.value = handlePageError(cause) }
  finally { if (turn === generation) busy.value = false }
}
async function follow(item: Relationship) {
  if (pending.value || !visible) return
  const turn = generation, key = scope(), school = schoolContext.id
  if (item.following && !await confirm(`取消关注 ${item.nickname}？${directMessageAvailability.enabled.value ? '双方将不能继续发送私信。' : ''}`)) return
  if (!visible || turn !== generation || key !== scope()) return
  pending.value = item.id
  try {
    await communityApi.follow(school, item.id, !item.following)
    const relation = await directMessagesApi.relationship(school, item.id)
    if (!visible || turn !== generation || key !== scope()) return
    invalidateFollow(`${scopeKey()}:${session.user?.id ?? ''}`, school)
    rows.value = rows.value.map(row => row.id === item.id ? relation : row)
    await load()
  } catch (cause) { if (visible && turn === generation && key === scope()) error.value = handlePageError(cause) }
  finally { if (turn === generation) pending.value = '' }
}
async function message(item: Relationship) {
  if (pending.value || !visible || !directMessageAvailability.enabled.value) return
  const turn = generation, key = scope()
  pending.value = item.id
  try {
    const value = await directMessagesApi.create(item.id)
    if (visible && turn === generation && key === scope() && directMessageAvailability.enabled.value) navigate(`/pages/user/directMessage?id=${encodeURIComponent(value.id)}`)
  } catch (cause) { if (visible && turn === generation && key === scope()) { directMessageAvailability.reject(cause); error.value = handlePageError(cause); await load() } }
  finally { if (turn === generation) pending.value = '' }
}
async function more(item: Relationship) {
  const turn = generation, key = scope()
  const selected = await new Promise<boolean>(resolve => uni.showActionSheet({ itemList: ['取消关注'], success: result => resolve(result.tapIndex === 0), fail: () => resolve(false) }))
  if (selected && visible && turn === generation && key === scope()) await follow(item)
}
function select(value: RelationshipKind) { kind.value = value; reset(); void load() }
function searchNow() { applied.value = search.value.trim(); reset(); void load() }
function hide() { visible = false; reset() }
watch(scope, hide, { flush: 'sync' })
onUnmounted(hide)
const privateMessagesEnabled = directMessageAvailability.enabled
watch(privateMessagesEnabled, enabled => { if (enabled && visible) { reset(); void load() } })
defineExpose({ show: () => { visible = true; void directMessageAvailability.refresh(); return load() }, hide, refresh: () => { reset(); return load() }, loadMore: () => load(true) })
</script>
<template>
  <view class="page compact-page">
    <SelectionTabs :items="tabs" :model-value="kind" label="本人的本校关注关系" id-prefix="direct-relations" @select="select" />
    <SearchControls v-model="search" placeholder="搜索昵称" :maxlength="100" :disabled="busy || !!pending" @submit="searchNow" />
    <text class="muted">仅展示本校有效成员。<template v-if="privateMessagesEnabled">互相关注后才能私信。获授权的平台或学校管理员可因监管查阅私信。</template></text>
    <view v-for="item in rows" :key="item.id" class="card">
      <button class="relationship-member lj-button--plain" :aria-label="`进入${item.nickname}的个人主页`" @tap="openUserHome(item.id)">
        <CommunityUserAvatar :source="item.avatar_url" :user="item.id" :size="80" />
        <text>{{ item.nickname }} · {{ item.is_mutual ? '已互关' : item.following ? '已关注' : '对方关注了你' }}</text>
      </button>
      <view class="row"><button v-if="privateMessagesEnabled && item.can_message" size="mini" :disabled="!!pending" @tap="message(item)">私信</button><button v-if="item.is_mutual" size="mini" :disabled="!!pending" :aria-label="`${item.nickname}的更多操作`" @tap="more(item)">更多</button><button v-else size="mini" :disabled="!!pending" @tap="follow(item)">{{ item.following ? '取消关注' : item.followed_by ? '回关' : '关注' }}</button></view>
      <text v-if="privateMessagesEnabled && !item.can_message" class="muted">{{ item.message_disabled_reason === 'mutual_follow_required' ? (item.following ? '对方回关后可私信' : '互相关注后可私信') : '当前无法发送私信' }}</text>
    </view>
    <PageStatus :busy="busy" :error="error" @retry="load()" />
    <text v-if="loaded && !rows.length && !error" class="status">暂无匹配的成员</text><button v-if="next" :disabled="busy" @tap="load(true)">加载更多</button><button v-if="rows.length >= 60" @tap="reset(); load()">返回第一页</button>
  </view>
</template>
<style scoped>
.relationship-member {
  display: flex;
  width: 100%;
  justify-content: flex-start;
  gap: 8px;
  padding: 0;
  text-align: left;
}
</style>
