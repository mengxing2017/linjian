# 本校热榜 JSON:API

推荐记录列表的 `post_excerpt` 为当前公开帖子正文摘要，最多 80 字符；帖子不再公开或不存在时为 `null`。新增、编辑和撤下响应不包含此字段。

所有端点都在 `/api/v1/schools/{school}` 下，响应使用 `private, no-store`。热榜读取要求本校成员身份。后台管理读需要 `operation.hot-ranking.read`，管理写和未发布预览还需要 `operation.hot-ranking.manage`。学校管理员默认拥有本校这两项权限；运营默认未获授予，平台可通过成员授权单独配置。后台写请求沿用登录 Origin 和 CSRF 校验。

| 方法与相对路径 | JSON:API 资源及行为 |
| --- | --- |
| `GET /hot-posts` | `hot-posts` 集合。旧客户端可传 `limit`，默认 10，范围 1–20。缺省 `period` 时保留 7 天窗口和原请求条数 `meta.limit`，周榜关闭时返回空集合。 |
| `GET /hot-posts?period=default` | 显式模式接受 `default`、`week`、`month`，返回 `meta.period`、`default_period`、`enabled_periods`、`effective_limit`。指定的周期关闭时有效条数为 0。全部关闭时两个周期字段均为 `null`，空集合使用 7 天元数据窗口。名次允许因个人点踩出现间断。 |
| `GET`、`PATCH /hot-ranking/settings` | `hot-ranking-settings` 单例。字段为两榜的 `*_enabled`、`*_limit`、`default_period`、`revision`。首次配置版本为 0。 |
| `GET`、`POST /hot-ranking/recommendations` | `hot-ranking-recommendations`。GET 必传 `period`，可带 `status`、`page`，每页 20 条。POST 提交周期、帖子、起止时间、优先顺序与理由。开始时间省略时立即生效。 |
| `PATCH /hot-ranking/recommendations/{id}`、`POST /hot-ranking/recommendations/{id}/withdraw` | 编辑传推荐字段和 `revision`，帖子及周期保持原值。撤下仅传 `revision`。 |
| `GET`、`POST /hot-ranking/preview` | `hot-ranking-previews` 单例。GET 必传 `period`，可带 `at`。POST 可附带拟发布的 `settings` 或 `recommendation` 及编辑记录 `recommendation_id`。返回模拟时间、数据基准、公开排序、可用名额及冲突记录 ID。 |
| `GET /hot-ranking/candidates?search=…` | `hot-ranking-candidates` 集合。搜索本校标题或帖子 ID，返回推荐资格。具备 `content.post.read` 时可查看非公开候选及不可推荐原因。 |

推荐 `status` 为 `scheduled`、`active`、`expired`、`withdrawn` 或 `invalidated`。推荐生效区间包含起点并排除终点。失去公开资格的记录以 `post_unavailable` 终止。`409 conflict` 表示版本冲突或记录已经终止。`409 hot_ranking_capacity_conflict` 表示重叠预约或容量冲突，错误详情包含相关记录 ID。`422 hot_ranking_post_unavailable` 表示目标当前无法推荐。

公共候选顺序最多复用 60 秒。每次读取都复核当前配置、生效推荐、公开资格和个人点踩，并返回最新计数。`ranked_at`、`validated_at`、`window_end` 表示该顺序对应的排序时间。
