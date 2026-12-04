# @linjian/api-contract

不部署的 TypeScript DTO/client 包，按 http、system、health、business 子路径导出。
前端仅在 feature 的 api/index.ts、api/client.ts、api/contract.ts 引用本包，不重复定义 HTTP DTO 或另写 fetch。

## 模块公开边界

`src/modules/**/index.ts` 与 `src/http/index.ts` 只显式导出公开符号，不定义类型、函数、状态或客户端实例，也不使用 `export *`。公共子路径由 `package.json#exports` 固定，使用方无需改动导入路径。

类型放在 `types.ts`；查询、路径、协议校验分别放在 `query.ts`、`path.ts` / `paths.ts`、`validation.ts`；客户端工厂放在 `client.ts`。浏览器单例放在 `default-client.ts` 或具名装配文件中。内部文件直接依赖具名文件，不反向导入入口；跨模块内部依赖也遵守此规则。

`http` 的浏览器 transport、会话/CSRF 单例、multipart 分别位于 `browser-transport.ts`、`browser-client.ts`、`multipart.ts`；平台无关客户端仍从 `client` 子路径导入。导出浏览器单例的入口仍会加载对应装配文件，本次拆分不承诺导入入口完全没有初始化，也不声明整个包 `sideEffects: false`。

`pnpm lint` 检查纯导出入口、内部反向依赖及循环依赖（包括类型导入）；`pnpm build` 自动执行该检查及 TypeScript 类型检查、平台中立编译。`pnpm test` 覆盖边界规则、客户端接线及当前 JSON:API 业务契约；两端的类型检查与独立构建验证实际消费者使用的公开入口，不再冻结重构前的全量符号清单。

## 单一 JSON:API 业务协议

`/api/v1` 结构化成功和错误响应统一为 `application/vnd.api+json`，后端使用固定版本的 Cairnkit `Resource`、`DocumentData`、`PrimaryData`、`error_document`。没有旧 `{data: DTO}`、`{error: ...}` 解包分支。

- 单资源：`{"data":{"type":"posts","id":"…","attributes":{"title":"…"}}}`。
- 集合：`{"data":[资源对象,…]}`；空集合为 `[]`。
- 无返回资源的命令（注销、领取、授权等）：`{"data":null}`。
- 错误：`{"errors":[{"status":"422","code":"validation","title":"Unprocessable Entity","detail":"…"}]}`；HTTP 状态码不折叠成 200。
- 写入：`{"data":{"type":"posts","attributes":{"title":"…","content":"…"}}}`；更新 DTO 的 `id` 由 client 移到资源顶层。服务端验证资源类型，拒绝扁平 JSON、保留字段冲突及不支持的关系写入。无参数命令不需要请求体。

client 统一编码/解码协议，向 feature 提供 `{id,...attributes}` 领域 DTO；列表返回 `{items,page?}`。只接受 JSON:API 成功文档和媒体类型，不能靠旧格式回退。`ApiError.status/code/message` 保持稳定；网关 HTML 或畸形错误使用通用提示。请求限定同源，保留 Cookie、CSRF、AbortSignal 和 Idempotency-Key。

健康探针 `/healthz`、`/readyz` 使用普通 JSON；图片上传请求为二进制、下载响应为图片；OAuth 是重定向。这些是明确的传输用途，不提供第二套业务 JSON 协议。不提供历史业务路由或图片 token 读取。

发帖、评论及阅读投影的固定平台表情、输入法兼容和自托管资源见 [Emoji 契约](community/emoji.md)。

## 分页与任务记录

帖子列表、我的发布、详情及审核状态的阅读边界见 [帖子阅读范围与审核状态](community/post-visibility.md)。普通帖子列表不包含作者自己的非公开帖子，只有 `mine=true` 可读取本人非删除的审核中或驳回记录。

本校热榜通过 `community` 子路径的 `hotPosts(school, {limit}, signal)` 读取，返回 `{items, meta}`，资源类型为 `hot-posts`，资源 ID 即帖子 ID。默认 10 条，范围 1–20；无分页，`meta` 必含窗口、排名/校验时点及实际请求上限。只接受同校、ID 唯一、排名连续、计数有效的摘要，缺失字段或旧普通 JSON 响应不回退；成功与空榜由 `fixtures/hot-posts.json`、`hot-posts-empty.json` 在 Rust/TS 两端共同验证。

帖子、评论、审计、发件、通知、反馈采用 `page[number]`、`page[size]`，默认 1/30，size 为 1–100，number 为 1–100000。旧 `page/page_size` 被拒绝。数据库多取一条，响应只保留请求页大小，并提供 `meta.page = {number,size,has_more}`；不伪造 total。前端据 `has_more` 控制翻页。学校/账号/成员/配置等完整选择列表不分页、不暗中截断，故没有 `meta.page`。


## 评论关系、线程与精确定位

评论写入仍使用 `POST /api/v1/schools/{school}/posts/{post}/comments` 的 `content`、`parent_id`。`parent_id` 始终是直接回复对象，`root_id` 由服务端维护用于归组；不接受客户端指定作者、引用摘要或根评论。

- 平铺 `comments` GET 保留原分页和排序，新增只读 `root_id`、`reply_context`。根评论上下文为 `null`；可用引用为 `{state:'available',id,author_id,author_name,excerpt}`，摘要最多 80 个 Unicode 标量；不可用引用仅为 `{state:'unavailable'}`。引用读取时按同校同帖、审核、可见、删除和账号隐私状态实时派生，不持久化原文快照。
- `commentThreads(school,post,page)` 读取 `/posts/{post}/comment-threads`，JSON:API 类型 `comment-threads`；资源 ID 为根评论 ID，属性包含 `school_id,post_id,root,reply_count,replies`。根按创建时间倒序，`replies` 预览最多两条，公开计数为所有可见正常后代。不可访问根为 `null`，仍保留可读后代。本人待审核项可见，不能据此暴露其他人的待审内容或计数。
- `commentReplies(school,root,page)` 读取 `/comment-threads/{root}/replies`，类型 `comments`，按创建时间、ID 正序独立分页。两个新集合 client 明确发送 `page[size]=30`，保留 `meta.page` 和分页窗口语义；客户端按 ID 去重，并提供刷新以处理并发插入导致的 offset 页移动。
- `commentContext(school,post,target)` 读取 `/posts/{post}/comments/{target}/context`，类型 `comment-contexts`，资源 ID 为目标评论 ID；属性包含 `root_id,target_id,school_id,post_id,root,reply_count,replies,page`。`replies` 为包含目标的有界 30 条窗口，`page` 为该窗口页码、大小及 `has_more`。目标为根时使用第一页；目标本身不可读时返回 404。后续可从该页继续读取回复，不扫描全部评论页。
- 评论通知保留 `object_id` 为评论 ID，并补 `target_comment_id` 与现有 `target_post_id` 共同导航；点赞无评论目标。审核通过后通知直接父作者和帖子作者，去重并排除发送者；自动和人工审核一致，重审不重复通知，不补发历史通知。

嵌套 `root`、`replies` 是评论值对象，包含自己的 ID 与同校同帖范围；外层仍使用 JSON:API 资源结构。新线程读取 client 严格校验类型、学校、帖子、根、直接父引用、唯一 ID、摘要边界和定位目标。共享 `comment-threads.json`、`comment-replies.json`、`comment-context.json`、`comment-thread-unavailable.json` 覆盖正常与不可用上下文。

## 关注人员搜索

`GET /api/v1/schools/{school}/follows?search=...` 搜索当前账号在该学校的**全部**关注关系，不以小程序已加载名单为范围，不分页、不截断。省略或空白关键词返回完整名单；去掉首尾空白后最多 100 个 Unicode 标量，按实际返回的 `display_name` 做不区分大小写的字面量子串匹配，`%`、`_` 不作通配符。展示名优先采用小程序昵称，否则账号展示名；只返回生命周期活跃账号，按账号 ID 排序。

客户端 `follows(school, search?)` 保持原无参数调用兼容。返回类型仍为 `Follow[]`，JSON:API 资源类型 `accounts`、属性 `display_name`，无匹配返回 `data: []`。权限和学校可用校验沿用既有规则，不接受 follower ID。机器契约见 `community/follows.openapi.yaml`，共享响应夹具为 `fixtures/follows-search.json`。

## 验证命令

```bash
pnpm --dir api-contract build
pnpm --dir api-contract test
```

`fixtures/system.json`、`post-created.json`、`not-found.json` 用于 client 的协议核对；Rust 路由测试验证独立项目标识、会话隔离和错误协议，miniapp-session 与来源签名 fixture 由两种语言共同核对。公开接口修改需同步后端、contract、fixture 与调用方。后端和前端必须同批发布，旧 client 不再兼容。

## 管理账号

管理账号由 Linjian 自主管理，不提供企业微信通讯录、成员绑定或 OAuth 接口。

## 来源接入

`source-events` 子路径导出完整来源消息及最小受理回执类型。签名只由 Rust 服务端实现，不在浏览器或小程序保存来源凭据。`fixtures/source-v2.json` 的 UTF-8 正文和 HMAC-SHA256 向量由 Rust 与 TypeScript 独立核对。

论坛管理通过本地 `source-outbox` 列表查看发件状态并重试原事件。群发送授权、设备与任务 client 不属于本包。

## 小程序账号注销授权

`cancellationChallenge` 与 `cancelAccount` 必须携带有效小程序会话，当前账号、微信身份及 challenge 归属必须一致。未认证返回 JSON:API 401 类错误，跨账号或后台会话调用返回权限错误。注销受理撤销会话，`cancellationStatus` 使用 POST 请求体中的短期 challenge 只读既有结果，不需要已失效的会话，不提供匿名注销写入。回执结构继续使用 `fixtures/account-cancellation.json`。
