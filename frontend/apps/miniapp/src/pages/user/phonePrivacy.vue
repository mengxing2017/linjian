<script setup lang="ts">
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { allowed, checking, error, retry } = useProtectedScreen()
</script>
<template>
  <view class="page">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <template v-if="allowed">
    <text class="heading">手机号实名认证与隐私规则</text>
    <view class="card">
      <text class="body">规则版本：linjian-phone-v1

访问平台须先登录。普通用户发布、评论、点赞前，需主动通过微信授权验证手机号。暂不授权仍可在原有学校权限内浏览，不影响账号登录。后台管理员、平台管理员使用有权限的后台身份发帖，无需手机号认证。

授权后，由 Linjian 后端向微信获取手机号、国家码及应用与时间校验信息，用于社区身份核验和必要的安全追溯。不收集身份证、人脸或通讯录，不把号码展示给其他用户，不用于营销或来源推送。微信手机号验证不等同身份证或学生身份认证。

号码在后端加密保存，仅保留必要的脱敏展示信息，不在小程序存储完整号码或授权凭证。当前号码保留至更换、撤回绑定或删除账号；更换或撤回时删除当前绑定中的原号码。核验操作审计不含号码明文，保留 180 天；请求去重记录保留 24 小时，到期由清理任务删除。备份中的资料随独立备份轮换清理，不恢复用于其他用途。

你可在个人资料中查看状态、微信授权更换号码，或撤回绑定并删除当前号码。撤回后停止普通用户新增发布、评论和点赞，仍可浏览及按权限删除内容。历史公开内容不因撤回而自动删除。

如需查阅、更正、删除其他资料或提出异议，可通过平台现有反馈入口联系管理员。依法需要保留的信息将限制处理，不另作营销用途。微信同时依据其自身隐私规则处理你在微信端选择或验证号码的过程。</text>
    </view>
    </template>
  </view>
</template>
