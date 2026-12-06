# 仿真帖子展示时间

`SeedRow.display_published_at` 继续是带时区的 ISO 8601 字符串，客户端类型和资源结构不变。允许过去、当前、未来的有效日期；后台录入按北京时间和分钟精度解释，存储与传输使用带时区的瞬时值。

- 修改字段只更新待提交表单，必须重新生成服务端预览并确认提交。
- 预览、提交和数据库来源约束均不得因时间处于未来而拒绝；预览中随机结果固定，提交仍使用原 revision、digest 和幂等键。
- 普通用户公开可见需同时满足既有学校/权限、账号、audience、审核与 visibility 约束，以及 `display_published_at <= 服务端查询时刻`。该时间下界仅新增于仿真来源，不扩大其他帖子的规则。
- 例：`2099-01-02T01:30:00Z` 表示北京时间 2099 年 1 月 2 日 09:30。09:29:59 不公开；09:30 起仍须审核通过且未隐藏、删除或撤销。后台有权限者可提前管理，但普通详情直链或互动不能绕过。
- 到时无需再次写入、提交或创建来源推送，下一次正常查询即可读取；已打开页面沿用原刷新策略。真实 `created_at`、审核和统计时间不改写。
- `SeedBatch.state` 保持 `preview | committed | revoked`，不新增 scheduled 枚举。Web 的“待展示”是时间条件提示，不等同于审核通过或服务器发布状态。

共享样例：`fixtures/post-seed-scheduled-preview-input.json`、`fixtures/post-seed-scheduled-preview.json`。Rust 序列化与 TS client 测试共同核对这些样例，公开阅读规则见 `post-visibility.md`。
