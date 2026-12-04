# 社区作者头像契约

社区帖子、帖子摘要、评论（包括 thread 预览、回复分页和 context）统一返回当前作者头像字段：

| 字段 | 类型 | 语义 |
| --- | --- | --- |
| author_avatar_url | string 或 null | 当前内容读者可读取的社区上传头像地址，或现有系统默认头像地址 |
| author_avatar_version | string 或 null | 上传头像为当前资产 UUID，系统默认头像为 default_avatar_key；用于缓存失效，不是访问凭证 |

TypeScript 为旧投影保留字段可选兼容；无头像/作者已注销时新投影显式返回 null。没有字段时客户端显示本地默认图。URL 和 version 不可不一致，上传路径的学校、内容类型和内容 ID 必须匹配当前投影。头像修改不会改变历史内容 revision 或生成来源 Outbox。

## 图片接口

- `GET /api/v1/schools/{school}/posts/{post}/author-avatar?v={version}`
- `GET /api/v1/schools/{school}/comments/{comment}/author-avatar?v={version}`

响应为图片二进制，不使用 JSON:API data 包装；失败沿用 JSON:API errors。请求需要项目现有登录认证、学校可读资格与内容普通读取权限。评论还需所在帖子可读，包含本人待审读取语义。个人屏蔽、注销作者、内容不可读、无头像返回不可读结果；越校不提供头像。管理员社区读取不绕过个人屏蔽，原管理端预览权限独立保留。

参数 v 仅用于区分客户端缓存。无论参数是否与最新版本一致，服务端只解析当前作者当前绑定头像，不能读取历史头像。接口不接受作者 ID、资产 ID 或文件路径作为读取输入。

成功响应携带 `Content-Type: image/*`、`X-Content-Type-Options: nosniff` 和 `Cache-Control: private, no-store`。上传头像通过新增内容入口读取，不扩大 `/api/v1/miniapp/avatar-assets/{asset}` 原有本人/管理端权限。

系统默认头像沿用 `/api/v1/miniapp/default-avatar-assets/student-v1-01` 至 `student-v1-30` 的版本化资源，保持原公开不可变缓存语义。隐藏/不可用内容投影不增加头像、版本或作者关联。

## TypeScript client 与 fixture

`createCommunityClient(client).authorAvatar(path, signal?)` 使用统一 binary transport。只允许上述含 UUID/version 的内容路径以及既有默认资源路径，拒绝外站、任意资产和额外查询参数，支持取消。

头像投影 fixture：[帖子](../fixtures/post-author-avatar.json)、[评论和回复](../fixtures/comment-author-avatars.json)。机器契约：[OpenAPI](author-avatars.openapi.yaml)。
