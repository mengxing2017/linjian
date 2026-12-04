# 小程序个人主页

个人主页用于展示当前学校内的用户资料、互动统计和内容，与“我的”个人中心、资料编辑页分开。点击个人中心头像或昵称、帖子作者、评论/回复作者以及关注/粉丝列表中的头像或昵称可以进入对应主页。无有效作者身份的内容不提供主页跳转。

## 展示与隐私

- 六项指标：动态、收藏、获赞、被收藏、关注、粉丝；所有数据限当前学校。
- 动态是主人发布且访问者可读取的帖子；评论是主人发出的评论与回复，不是收到的评论。
- 获赞/被收藏分别统计主人公开可读帖子上的有效点赞/收藏关系，不包含评论获赞。
- 收藏仅展示可读帖子的数量，明细始终仅本人通过既有收藏页查看。
- 赞同是主人点赞的帖子，默认仅本人可见。本人可在赞同标签中选择“管理可见性”，确认后向本校成员公开；可随时改回私有。
- 赞同按帖子发布时间排序，关注/粉丝按账号 ID 稳定排序，不虚构历史点赞或关注时间。
- 本人可以看到既有规则允许的待审、驳回和仅自己可见内容，他人不能看到。因此本人和他人看到的动态数可能不同。
- 所有列表与统计均执行学校资格、审核、可见性、注销和访问者屏蔽规则；不提供“不喜欢的内容”列表。

隐私改变后服务端的新读取立即生效；已打开的其他设备页面在重新显示或刷新时复核，不承诺撤回已经显示的内容，也不引入跨用户实时推送。

## 操作与状态

本人主页可编辑既有头像昵称，他人主页可关注/取消关注。关注与粉丝统计进入分页关系列表，支持搜索与关注操作；不能替别人移除关系，也不能自关注。

动态、评论、赞同各自维护分页与滚动位置，下拉刷新当前统计和列表，返回页面重新校验权限。内容及关系列表沿用每组三页的裁剪窗口，可返回上一组，避免无限累积页面节点。点击评论摘要跳转原帖并定位评论。列表加载失败不会被当成零条数据，分页失败保留已有条目。换号、换校和过期请求不得回填旧资料。

## 接口与实现

新增路由：

```text
/pages/user/home?school=<school-id>&user=<account-id>&tab=posts
/pages/user/relations?school=<school-id>&user=<account-id>&kind=followers
```

新增 JSON:API 接口以 `/api/v1/schools/{school}/community-users` 为根：

- `GET /{user}`：安全资料、六项统计与访问者能力。
- `GET /{user}/posts`、`/{user}/comments`、`/{user}/liked-posts`：独立分页内容。
- `GET /{user}/following`、`/{user}/followers`：分页关系及昵称搜索。
- `PATCH /me/preferences`：显式更新赞同可见性，携带 `revision`；缺行版本为 `0`，并发冲突返回 `409`。
- `GET /{user}/avatar?v=<version>`：学校与账号授权的版本化头像，不暴露私人存储地址。

分页默认 20 条、最多 50 条。私有赞同列表返回 `403 / profile_likes_private`，不返回隐藏 ID、数量或正文。只读响应使用 `private, no-store`，资料的 `meta.calculated_at` 是数据库读取快照时点。读取不增加浏览、通知或 Outbox。

`0015_community_user_profiles.sql` 是追加的 forward-only migration，新增本校赞同隐私偏好与作者/关系读取索引；不改既有基线，不补造行为时间。偏好纳入独立离线快照的表清单，快照格式升级为 `15`，导出和导入须使用配套版本工具，不直接接收旧格式快照。

实施与验证分别位于 Rust `community` 分层、`api-contract` 共享客户端和小程序 community feature。Web 不导入小程序代码，管理侧用户对象不用于社区主页。

验证：`make check-web`、`make check-miniapp`、`devbox run -- make check-backend`。数据库测试仅使用 `LINJIAN_TEST_DATABASE_URL`；可通过 `devbox run -- cargo run --locked --manifest-path backend/Cargo.toml --example test_database` 创建临时隔离 PostgreSQL 并执行集成测试。
