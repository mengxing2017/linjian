# Linjian 空库基线

仅支持首次在空的、使用 UTF-8 编码的独立 Linjian 库初始化。部署人员在首装前重建目标空库；应用不清库、不覆盖旧 SQLx 账本，也不运行旧运营升级桥接。部署后新增迁移按编号追加，不改已执行文件。

| 顺序 | 领域 |
| --- | --- |
| `0001_identity.sql`、`0002_schools_site_legal.sql` | 账号与会话、学校与权限、站点与法律文档 |
| `0003_media.sql`、`0004_miniapp_lifecycle.sql` | 媒体与 Logo、微信身份和生命周期、资料与认证 |
| `0005_community.sql`、`0006_direct_messages.sql` | 帖子、评论、互动、通知、审核与私信 |
| `0007_operations.sql`、`0008_source_publication.sql`、`0009_statistics.sql` | 运营入口与弹窗、来源和 Outbox、统计 |
| `0010_cross_context_references.sql` | 跨领域外键 |
| `0011_identity_school_media_rules.sql`、`0012_community_messaging_rules.sql`、`0013_operations_source_rules.sql` | 领域函数、视图、依赖函数的检查和触发器 |
| `0014_initial_data.sql` | 代际 2 标记与默认值，不含业务数据 |

离线 `forum-snapshot` 仅接收格式 19；16–18 不转换。详见 [快照与部署手册](../../docs/runbooks/migration.md)。

迁移验证命令：`python3 tools/test_migrations.py --bin-dir /path/to/postgresql/bin`。
