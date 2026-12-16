import type { Notification } from './api'
export function schoolChangeNotice(item: Notification) {
  if (item.kind === 'verification_result' && item.payload && 'verification_kind' in item.payload) {
    const kind = item.payload.verification_kind === 'student' ? '学生认证' : '商家认证'
    return {
      title: `${kind}${item.payload.status === 'approved' ? '已通过' : '未通过'}`,
      body: '请在认证中心的申请记录中查看结果。',
    }
  }
  if (item.kind !== 'school_change_result' || !item.payload || !('to_school_id' in item.payload)) return undefined
  const result = item.payload
  const school = result.to_school_name
  if (result.status === 'approved') return { title: '换校申请已通过', body: `你申请更换至「${school}」的请求已通过。当前学校和权限以重新登录后的信息为准。` }
  if (result.status === 'invalidated') return { title: '换校申请已失效', body: `你申请更换至「${school}」的请求因学校绑定或账号状态发生变化已失效。` }
  if (result.reason_code === 'review_timeout') return { title: '换校申请已超时结束', body: `你申请更换至「${school}」的请求未在规定时间内完成审核，已结束。你可在符合申请条件时重新申请。` }
  return { title: '换校申请未通过', body: `你申请更换至「${school}」的请求未通过。原因：申请未满足换校审核要求。` }
}
