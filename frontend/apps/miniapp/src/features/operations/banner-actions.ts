import { validPostTarget } from '../identity/return-target'

export async function executeBannerAction(action: unknown, school: string) {
  if (!action || typeof action !== 'object' || !('kind' in action)) throw new Error('广告动作不可用')
  if (action.kind === 'none') return
  if (action.kind !== 'internal_page' || !('page' in action)) throw new Error('首页广告只允许站内访问')
  switch (action.page) {
    case 'feed': await uni.switchTab({ url: '/pages/tabs/home' }); return
    case 'post': {
      if (!('object_id' in action) || typeof action.object_id !== 'string' || !validPostTarget(school, action.object_id)) throw new Error('帖子目标无效')
      await uni.navigateTo({ url: `/pages/index/detail?school=${encodeURIComponent(school)}&id=${encodeURIComponent(action.object_id)}` }); return
    }
    default: throw new Error('站内目标不可用')
  }
}
