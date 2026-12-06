# 空库分类基线

项目尚未上线，数据库仅支持从空的独立 Linjian 库初始化。最终结构直接定义在以下 10 个分类基线中；已吸收并删除 `0011`—`0020` 的增量脚本，不保留升级中间状态、历史数据回填或旧协议转换。

SQLx 按编号依次执行：

| 文件 | 内容 |
| --- | --- |
| `0001_identity_schools_settings.sql` | 账号、生命周期、注销、学校、成员权限、会话、审计、站点配置及法律文件 |
| `0002_media.sql` | 文件资产、图片处理约束、引用与租约、运营媒体、二维码验证及 Logo 变体 |
| `0003_community.sql` | 帖子、图片及发布快照、评论线程、通知与投递去重、互动、审核、案件及导入 |
| `0004_miniapp.sql` | 小程序身份、注册禁令、默认头像、注册上传配额、菜单、换校、手机号核验及入驻会话 |
| `0005_operations.sql` | 广告、二维码、服务入口、发布快照、营销及报告 |
| `0006_source_outbox.sql` | 来源连接、学校路由、v2 Outbox、发布准备、消息广告及冻结证据 |
| `0007_statistics.sql` | 注册事实、活跃事件、统计覆盖范围与快照 |
| `0008_foreign_keys.sql` | 跨表外键，解决跨域及循环依赖 |
| `0009_functions_triggers.sql` | 当前函数、权限目录、依赖函数的约束及触发器 |
| `0010_initial_data.sql` | 安装元数据与默认配置，不包含业务数据 |

函数仅保留最终定义。学校广告的查看、新增、修改和删除均要求平台显式授权。评论根关系从首次写入即受约束，通知去重记录随实际通知产生。帖子、运营入口与反馈删除时执行对应的关联和媒体生命周期规则，不运行存量修复。

帖子和反馈图片分别只接受 `post_jpeg_v2`、`feedback_jpeg_v2`，必须为非空且不超过 1 MiB 的 JPEG；不接受 v1 或无版本图片。其他资产用途保持各自校验。二维码策略为静态 PNG/JPEG、≤512 KiB、短边≥256px、长边≤1600px，验证记录必须由真实校验产生。

离线快照仅接受当前格式 14，保留评论线程、通知去重证据、账号通知作用域及非敏感结果，不转换旧快照。来源凭据只在后端，论坛正文与 Outbox 仍在同一事务提交。

曾执行整理前迁移的可丢弃测试库需要重新创建为空库，不能只清除 `_sqlx_migrations` 后重跑。标准 SQLx migrator 保留校验和验证。正式部署后新增结构变更继续追加 forward-only migration。

后续 `0018_message_advertisement_separator.sql` 以 forward-only 方式升级广告冻结约束：新消息使用 `summary-20-ad-tail-v2`，追加广告与超长省略统一计入两个 LF；历史 `v1` 快照仍按一个 LF 校验。迁移不重写冻结请求或历史证据，不修改既有迁移及其校验和，离线快照可保留两种冻结版本。

`0019_seed_display_time.sql` 放开仿真帖未来展示时间的来源触发器限制，保留来源、学校、作者、批次撤销和时间不可变约束。公共可见函数改为 STABLE，按服务端查询时间判断仿真帖是否到时；普通来源行为不变。配套显式时刻谓词用于无等待的边界回归，迁移不改写已有帖子或新增发送任务。

验证：

```sh
python3 tools/test_migrations.py --bin-dir /path/to/postgresql/bin
make check-web
devbox run -- make check-backend
devbox run -- cargo run --locked --manifest-path backend/Cargo.toml --example test_database
```

SQL 检查使用临时 PostgreSQL 单用户模式。最后一个命令创建独立临时 PostgreSQL，仅通过 `LINJIAN_TEST_DATABASE_URL` 执行集成测试，无生产地址回退。研发验收不进入业务运行门禁。
