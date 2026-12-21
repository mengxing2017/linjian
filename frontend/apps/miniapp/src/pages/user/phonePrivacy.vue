<script setup lang="ts">
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { allowed, checking, error, retry } = useProtectedScreen()
const sections = [
  {
    title: '收集什么、用在哪里',
    paragraphs: [
      '仅在你主动授权后，平台才会向微信获取手机号、国家码及应用与时间校验信息，用于社区身份核验和必要的安全追溯。',
      '不收集身份证、人脸或通讯录，不向其他用户展示号码，也不用于营销或内容推送。微信端选择和验证号码的过程适用微信自身的隐私规则。',
    ],
  },
  {
    title: '如何保存、保留多久',
    paragraphs: [
      '号码在服务端加密保存，小程序仅展示脱敏信息，不存储完整号码或授权凭证。号码保留至更换、撤回绑定或注销账号；更换或撤回时，原号码从当前绑定中删除。',
      '核验操作记录不含完整号码，保留 180 天；防止重复提交的记录保留 24 小时。备份随备份轮换清理，不恢复用于其他用途；依法需要保留的信息将限制处理。',
    ],
  },
  {
    title: '如何更换、撤回或反馈',
    paragraphs: [
      '你可在个人信息页查看核验状态、通过微信更换号码，或撤回绑定。撤回后不能再发帖、评论或点赞，但仍可浏览及按权限删除内容；历史公开内容不会自动删除。',
      '如需查阅、更正、删除其他资料或提出异议，可通过平台意见反馈入口联系我们。',
    ],
  },
]
</script>
<template>
  <view class="page">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <view v-else class="phone-rules">
      <view class="rules-summary">
        <text class="rules-badge">实名认证</text>
        <text class="rules-lead">发帖、评论和点赞前需核验身份</text>
        <text class="rules-body">平台采用微信手机号进行实名认证。暂不验证，不影响登录和在原有学校权限内浏览。</text>
      </view>

      <view v-for="section in sections" :key="section.title" class="rules-section">
        <text class="rules-title">{{ section.title }}</text>
        <text v-for="paragraph in section.paragraphs" :key="paragraph" class="rules-body">{{ paragraph }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.phone-rules { display: flex; flex-direction: column; gap: 12px; padding-bottom: 12px; }
.rules-summary, .rules-section { border-radius: 16px; padding: 16px; }
.rules-summary { background: #e7f4ee; color: #174633; }
.rules-section { background: #fff; color: #17232e; }
.rules-badge { display: inline-block; padding: 4px 8px; border-radius: 10px; background: #d5ece1; font-size: 12px; line-height: 1.4; }
.rules-lead, .rules-title, .rules-body { display: block; }
.rules-lead { margin: 8px 0 6px; font-size: 20px; font-weight: 700; line-height: 1.35; }
.rules-title { margin-bottom: 8px; font-size: 16px; font-weight: 700; line-height: 1.4; }
.rules-body { color: #42505b; font-size: 14px; line-height: 1.65; }
.rules-body + .rules-body { margin-top: 8px; }
</style>
