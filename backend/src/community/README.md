# 社区业务

状态：已实现并在 bootstrap/http 装配。运行和验收见 根 README.md 与 docs/runbooks/migration.md。

职责：帖子、评论、互动、关注与站内通知。

## 模块边界

生产 `mod.rs` 只声明及导出模块。帖子和评论输入分别在 `domain/post.rs`、`domain/comment.rs`，保持 `community::domain` 的显式公共导出；已有正文、标签、审核、举报及推荐规则继续由各自领域模块拥有。

`north/local` 与 `north/remote` 按帖子、评论、审核、举报、互动、通知等能力拆分。应用服务仅依赖 `south/port` 的窄契约，不再依赖具体仓储默认泛型或文件解析 adapter。导入解析和模拟头像读取经各自端口执行。具体仓储在 `bootstrap` 装配，SQL 和同事务跨上下文协作保留在 PostgreSQL adapter 内，不拆散媒体生命周期锁、正文、审核、审计及来源事件的一致性关系。

原宽 `Store` 已拆为 `PostQueries`、`PostCommands`、`ContentPolicy`、`PostManagementStore`、`PostRecommendationStore`、`PostImportStore`、`ReviewStore`、`CommentStore`、`InteractionStore`、`NotificationStore`、`CaseStore`。模拟投稿继续使用独立 `post_seed::Store`。

## 帖子搜索

`GET /api/v1/schools/{school}/posts?search=关键词` 复用帖子列表接口，只搜索当前授权学校内的标题或完整正文。关键词按 ECMAScript 边界空白规则规范化，非空时最多 100 个 Unicode 标量值；空值仍表示不筛选，兼容首页及个人列表。客户端和 Rust 共用规范化 fixture。

查询使用参数绑定和显式 `ESCAPE '!'`，`!`、`%`、`_`、反斜杠均按字面处理，英文匹配大小写不敏感。不拆词、不按相关度排序，沿用置顶、人工顺序、展示发布时间和 ID。服务层保留成员授权，adapter 校验学校有效性及现有作者／读取权限可见范围；列表查询不增加浏览计数或生成 Outbox。

小程序首页学校标题旁进入 `/pages/index/search` 的独立搜索页，空输入不请求列表；`view=mine`、`view=collect` 仍进入个人列表。搜索结果只保存在页面内，分页及重试使用已提交关键词，切换学校或账号时使旧结果失效。`backend/tests/post_search/search.rs` 覆盖字面匹配、权限、JSON:API 分页、排序与只读边界。

## 帖子读取缓存

`LINJIAN_POST_CACHE_MODE` 默认 `hybrid`，依次尝试内存、本地硬盘和 PostgreSQL。可设为 `memory` 仅启用内存，或设为 `off` 关闭缓存。首页缓存覆盖默认 10 条摘要首屏。`LINJIAN_POST_CACHE_DETAIL=true` 单独启用公开帖子详情缓存。开关由 API 实例启动时读取。

`hybrid` 默认使用本地媒体存储根下的私有 `.post-cache` 目录，默认命名空间为媒体存储卷标识。多实例部署时，可以在各实例分别用 `LINJIAN_POST_CACHE_DIR` 指定独占的本地持久卷绝对路径。恢复数据库或替换数据集时，清理缓存目录或用 `LINJIAN_POST_CACHE_NAMESPACE` 轮换命名空间。磁盘目录不可用时使用内存缓存并记录错误。实例重启后按当前版本和有效期读取硬盘缓存。

学校版本随影响公开帖子投影的写事务更新。读取时核对当前授权与学校版本，再组装观看者的个人状态。Moka 合并同键回源并短暂缓存回源错误。同机硬盘使用 Tokio 文件接口写入带校验的 JSON 条目。详情浏览计数沿用原有有界更新。

使用 `linjian_post_cache_reads_total` 按读取类型和来源比较命中与回源，结合 `linjian_post_cache_access_seconds`、`linjian_post_cache_origin_rejected_total`、`linjian_post_cache_disk_bytes` 和 `linjian_post_cache_disk_errors_total` 观察鉴权、并发及磁盘预算。首页专项压测使用 `read-first-page-burst`。

## 通知未读汇总

`GET /api/v1/schools/{school}/notification-summary` 返回当前认证账号在指定学校可访问通知的未读总数，JSON:API 类型为 `notification-summaries`，资源 ID 与 `school_id` 均为学校 UUID，`unread_count` 为非负整数。该响应是个人汇总而非学校公共数据，使用 `private, no-store`。

服务层执行成员授权，adapter 校验学校有效性；账号来自 Actor。列表与 COUNT 共用 `south/adapter/postgres/notification_visibility.sql` 中的可见性条件，计数额外要求 `read_at IS NULL`。沿用现有单条已读幂等接口，不生成 Outbox、发送任务或额外通知；本次不新增统计表或数据库 migration。

`backend/tests/notification_summary/visibility.rs` 在显式隔离测试库内验证跨学校、跨账号、分页总数、重复已读、审核/删除可见性、JSON:API fixture、HTTP 认证、停用学校及无来源推送副作用。

小程序使用账号级 `GET /api/v1/miniapp/notification-summary`，返回 `account-notification-summaries`。账号结果通知可跨学校保留，学校通知仅统计当前绑定且可访问学校；保持 `private, no-store`，不缓存汇总值。统计 SQL 位于 `south/adapter/postgres/account_notification_summary.sql`，将普通通知与帖子／评论可见性检查分开聚合，复用 `0003_community.sql` 的账号未读索引。该查询与旧可见性表达式的计数等价性、账号共享读锁及封禁写锁屏障在 `backend/tests/school_changes/workflow.rs` 中回归。

账号级列表和摘要使用账号／资料共享锁，已读写入保持排他锁；共享锁仍与换校、封禁和注销互斥，并在事务内重新校验会话。摘要 debug 日志 `account notification summary completed` 分别记录数据库连接获取、身份校验、聚合及总耗时，可用于区分连接池、锁等待与 SQL 开销。`devbox run -- cargo run --locked --manifest-path backend/Cargo.toml --example notification_summary_probe` 只启动一次性 PostgreSQL，可复现执行计划、一万条未读通知和同账号并发读锁场景，不连接现有业务数据库。

约束：审核状态与展示状态分离；浏览、点赞和计数更新不得触发发送。

模块边界：

- domain/：领域对象、约束与状态转换，不依赖 Axum/SQLx。
- north/local/：用例编排与事务边界。
- north/remote/：路由、DTO 与身份提取，不写 SQL。
- south/port/：仓储与外部能力接口。
- south/adapter/postgres/：SQL 与行转换。

业务与权限回归位于 backend/tests/forum_database.rs 与 forum_boundary.rs，共享 client 位于 api-contract/src/modules/business。

## 本校热榜

`GET /api/v1/schools/{school}/hot-posts` 缺省周期时沿用旧版 7 天周榜契约。显式 `period=default`、`period=week` 或 `period=month` 返回学校启用状态和默认周期。自然候选使用最近 7 天或 30 天内发布的本校公开帖子。详见 [本校热榜契约](../../../api-contract/community/hot-ranking.md)。

自然排名使用当前有效点赞 `L` 和有效评论条数 `C`，`E=L+2*C`，最低 `E>=3`，分数为 `E/(age_hours+2)^0.6`。发布时间取 `display_published_at`。自动席位为最近 48 小时发布且达标的帖子预留最多两席。人工推荐按运营配置的顺序排在前部，至少保留一个自动席位。推荐和自然候选去重，个人点踩过滤后按公共排序补位。

查询在短时只读可重复读事务中完成，语句超时为 1500ms。API 使用 Moka 在进程内缓存公共候选顺序，有效期为 60 秒，最多 512 个缓存条目，每个条目最多 64 个候选 ID。缓存键包含学校、周期、配置版本和当前生效推荐。每次请求按当前读取快照校验帖子可见性、资格和个人点踩，并读取最新计数。`ranked_at`、`validated_at`、`window_end` 沿用同一值，表示排序使用的数据库时点。响应使用 `private, no-store`，读取热榜不增加浏览、通知或 Outbox。已打开首页通过重新显示、下拉及前台 60 秒刷新复核。

`backend/tests/hot_posts/ranking.rs` 覆盖固定时间窗口、排名、权限及推荐生命周期。容量测试合成 3 万帖子、13 万点赞及 11 万评论，热点学校有 1 万周榜候选和 2 万月榜候选。测试输出查询计划及 20 并发下的 HTTP 延迟，并使用 `LINJIAN_TEST_DATABASE_URL` 指定的隔离库。

```sh
devbox run -- cargo test --locked --manifest-path backend/Cargo.toml --test hot_posts_performance -- --ignored --nocapture
```

该命令只接受 `LINJIAN_TEST_DATABASE_URL`；在合成数据写入后执行 `VACUUM ANALYZE`，测量稳定态而非受控冷缓存。拟定 p95 预算为 500ms，须结合测试硬件解释；失败时保留带 `forum_hot_capacity_` 前缀的隔离 schema 便于诊断。容量测试和发布验收不进入业务启动或写入门禁。

热榜通过候选 ID 数组分别聚合点赞、评论，完整计算后才取 Top N。新增公开帖子时间窗口覆盖索引、有效评论部分索引及点赞部分索引；点赞索引只含学校/帖子 ID，避免计数时读取包含账号和 kind 的完整主键。索引仅优化读取，不改变互动写入和审核资格。

## 当前写入协议

作者删除使用 `DELETE /api/v1/schools/{school}/posts/{id}`，必须提供双引号包围的正整数 `If-Match` 版本；仅作者本人可操作，返回 JSON:API `data: null`。后台删除、展示状态及置顶分别使用 `post-management` 命令，不再支持旧 `visibility + top_sort` 写入。

审核及管理响应使用 `is_top`，排序使用 `sort_order`。审核来源仅为 `human/automatic`，待审来源可为空。来源版本、内容版本及发布证据必须完整，不支持缺失证据回退。

`POST /cases` 仅接受类型化举报；反馈统一使用 `/feedback` 并显式指定类型。旧 ID 映射、旧媒体令牌和旧反馈写入不再存在。当前结构直接纳入 `0003_community.sql` 空库基线，不创建再删除兼容表或旧排序字段；离线快照仅接受格式 16。
