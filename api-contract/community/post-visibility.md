# 帖子阅读范围与审核状态

`GET /api/v1/schools/{school}/posts` 与 `GET /api/v1/schools/{school}/post-summaries` 使用相同的阅读范围。

- 普通范围（省略 `mine` 或 `mine=false`）：仅返回 `audience=public`、`audit_status=approved` 且 `visibility=visible` 的帖子，包括读取作者自己的帖子时。
- 我的发布（`mine=true`）：只返回当前账号、当前学校的非删除帖子，包含自己的仅自己可见、待审核、审核驳回及隐藏/下架帖子。
- `status`、`search`、`tag`、`kind=following/collect` 只能进一步收窄结果，不能扩大阅读权限。普通范围请求 `status=pending/rejected` 返回空集合。
- 普通列表不因后台身份扩大范围；合法 `AdminBrowser` 会话在独立治理接口及详情中的 `content.post.read` 治理权限保留；同一管理员的小程序会话不享有该例外。`mine=true` 在管理会话中仍限定当前作者。

过滤先于排序和数据库分页执行，`meta.page.has_more` 按可读取结果计算。当前学校、成员身份、个人不喜欢及账号相关过滤继续生效。热门帖子仍只返回已通过且正常可见的帖子。

详情保留作者本人读取非公开、非删除帖子的能力。普通非作者读取非公开帖子返回不可读取结果，不能通过分享、通知或媒体路径绕过现有权限。非公开帖子的互动和分享能力仍为关闭状态。

响应结构、资源类型、TypeScript client 和 fixture 的审核枚举保持兼容：`audit_status` 仍为 `pending | approved | rejected`，用于协议解析和状态核对。小程序不将 `approved` 渲染为审核状态标签；我的发布及作者详情仅提示 `pending=待审核`、`rejected=未通过审核`，非正常可见性另行提示。

作者范围及切换命令见 [post-audience.md](post-audience.md)。
