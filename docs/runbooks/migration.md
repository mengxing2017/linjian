# 论坛数据迁移操作

## 数据库初始化

首次启动只在空的独立 Linjian 库执行 `backend/migrations/` 分类基线，目录分工与顺序见该目录的 `README.md`。当前没有历史数据，旧增量迁移及回填脚本已移除，不兼容整理前的 `_sqlx_migrations` 记录；曾执行旧迁移的可丢弃本地测试库需重新创建，不可只清除迁移记录后重跑。后续已部署结构变更继续使用 forward-only migration。

以下快照工具用于同版本 Linjian 实例之间的显式离线迁移，不是旧迁移序列的升级或兼容工具。

工具仅对显式连接操作：导出读取 `LINJIAN_MIGRATION_SOURCE_URL`，导入读取 `LINJIAN_MIGRATION_TARGET_URL`，无应用或生产地址回退。先在隔离备份副本完成演练。此说明不是已执行的生产操作。

API 和快照工具均通过 `LINJIAN_MEDIA_ROOT` 指定文件目录，默认 `/data/media`；导出时须指向源数据库对应的文件卷，导入时须指向目标文件目录。配置只使用环境变量，无需 TOML 文件。新快照包含已就绪资产的文件字节，导出时校验长度及摘要，导入时将文件写入目标目录并关联目标存储标识。

## 导出

```sh
cargo run --locked --manifest-path backend/Cargo.toml --bin forum-snapshot -- export /secure/path/forum-snapshot.json
```

导出使用 REPEATABLE READ READ ONLY 事务获取一致快照；只读取论坛表白名单。包含学校、设置、全部后台账号与密码哈希、成员和角色、社区和审核、运营资源、媒体字节、关联历史标识和论坛审计。

源连接使用专用只读数据库角色；文件以 create_new 和 0600 创建，不覆盖已有文件。工具只输出摘要和数量，不打印数据库地址、密码、正文或快照数据。

## 导入与核对

```sh
cargo run --locked --manifest-path backend/Cargo.toml --bin forum-snapshot -- import /secure/path/forum-snapshot.json
# 含 wx_openid 时，仅在继续使用同一微信小程序 AppID 的情况下加 --same-wechat-app
```

目标应为全新的独立数据库。工具拒绝迁移已有的非 Linjian 数据库；建立论坛独立基线后，拒绝覆盖已有论坛业务数据。导入在单事务中执行，显式处理外键次序与生成列，导入后按表比较原始内容及媒体字节；任一差异回滚。成功记录源摘要、目标摘要、每表数量和迁移批次。

学校、用户、内容等 UUID 保持不变。会话、OAuth state、平台缓存、旧来源密钥、目标群、手机和发送事实不导入；原发送账本继续留在原项目。历史帖子不生成事件，初始来源版本由其 revision 建立，后续编辑和撤回继续递增；不会自动重发历史内容。

若 AppID 改变，openid 也改变，不能使用 `--same-wechat-app`。须先提供可核对的身份映射和新绑定流程；工具会拒绝直接导入此类快照，避免生成无法登录或串号的账号。密码哈希沿用现有 Argon2 验证实现；抽样验证失败时使用论坛平台管理员重设密码，旧会话始终失效。

导入工具目前按完整快照加载数据；大媒体库需预估内存及维护窗口，不能未经演练直接执行。快照包含当前 Linjian 数据库登记且已就绪的文件资产，不抓取外部链接，也不复制未登记在资产表中的目录文件。

## 最终交接与回退

1. 迁移清单、独立构建和演练核对通过前，不改动 wekeeper。
2. 约定最终窗口，使用现有运维能力暂停旧论坛所有写入口，保持转发链路运行。若现有能力不足，先落实外部流量隔离，不能提前改造原代码。
3. 重新导出最终快照，导入新的目标库，核对数量、正文、媒体、审核可见性、学校成员权限、登录与后台账号管理。
4. 切换 Web、管理后台、小程序地址与合法域名，确认 linjian 成为唯一论坛写入方。Outbox 可先持久积压；接收端联调不阻塞论坛运行。
5. 论坛迁移完成后，才单独推进 wekeeper 来源接入、来源切换及旧实现清理。此仓库不执行这些改造。

切换前可撤回新入口。新论坛产生写入后，停止写入并核对全部新增变更后才能考虑回退，否则优先前向修复。不得恢复旧快照覆盖发送事实，不得重放历史成功任务，不执行 down migration。原项目的其他现有工作不得覆盖或回退。

导入成功后记录 source_import_batches 与 source_imported_posts，delivery_intent 固定为 false。导入历史不建立来源路由投影，不因学校重新启用或配置路由自动补投；真实正文编辑后才开始该内容的实时来源版本。

## 图片生命周期与快照版本 14

快照只接受版本 `14`，包含必填的 `upload_sha256` 与帖子图片必填的 `processing_version`，保留资产的 `ever_bound`、`gc_after`、持久化删除状态和素材用途，以及学校成员授权版本与覆盖、学校消息广告修订和审核决定、来源消息广告采用快照。当前没有历史业务数据，不兼容或转换旧快照，不回填缺失字段。学校授权栅栏是派生结构，随学校插入自动生成，不从快照重复导入。导入核验已删除帖子无帖子引用、引用资产处于就绪状态且已标记绑定历史，并校验广告当前指针、审核证据、学校归属和最终消息快照。临时草稿租约和登录会话不迁入；原来由临时保护保留的孤立资产，在目标后台首次核验后获得完整宽限期。

导出在建立只读一致性快照前取得共享文件协调锁，直至文件读取结束；后台清理以对应排他锁覆盖认领、磁盘删除和元数据收尾。连接异常或任务取消时关闭专用连接释放锁，不将带锁连接归还连接池。

帖子软删除与图片引用释放同事务提交；其他帖子、不可变审核快照、有效草稿租约均保护文件。失去最后一项保护后，默认等待 24 小时，再由启动时及每小时的有界后台任务清理；`LINJIAN_MEDIA_ORPHAN_GRACE_HOURS` 可设置为 `1..=168`，修改后重启。新上传的暂存期限仍使用原来的上传 TTL。历史审核快照不自动过期，不能为了释放空间直接移除其引用。

升级迁移仅修复引用和安排清理，不删除磁盘文件；存量孤立资产默认得到迁移起算的完整 24 小时。应用写事务及后台任务使用环境变量配置；直接执行迁移的缺省宽限期为 24 小时，可在受控迁移事务中用 `set_config('linjian.media_orphan_grace_hours','48',true)` 显式覆盖。首次上线应核对下列汇总及清理日志中的认领、成功、失败和保护跳过数量：

```sql
-- 已删除帖子不应仍有帖子引用（应为 0）。
SELECT count(*) FROM file_asset_references r JOIN posts p ON p.id=r.object_id
WHERE r.object_type='posts' AND p.visibility='deleted';
SELECT state, count(*), count(*) FILTER (WHERE gc_after<=now()) AS due
FROM file_assets GROUP BY state;
SELECT object_type, count(*) FROM file_asset_references GROUP BY object_type;
```

磁盘删除失败保留 `pending_delete` 并退避重试；文件不存在视为成功，数据库收尾失败也可在下轮恢复。若发现待删除资产仍有保护，任务会记录异常并停止删除该资产。数据库记录不能恢复已删除文件，恢复必须使用配套数据库和文件备份。


### 帖子图片关联

帖子图片使用 `post_images` 保存同校 `post_image` 资产与连续顺序，发布时通过 `publication_snapshot_images` 冻结图片集合。`posts` 不再持久化 URL 数组；读取 URL 和尺寸等元数据从关联资产投影。快照版本 14 同时导入、导出这两张表和压缩策略元数据，不接受旧格式快照；目标仍必须是空的独立 Linjian 数据库。

帖子图片关联已纳入 `backend/migrations/0003_community.sql` 空库基线，相关外键及函数/触发器分别位于 `0008_foreign_keys.sql`、`0009_functions_triggers.sql`。本次整理仅用于已清空的独立数据库，不包含 URL 回填、旧迁移记录或旧客户端兼容。

运营资源使用 `operation_resources`（广告、群二维码、服务入口）和 `operation_resource_publications`（发布快照）。快照版本 14 不包含已删除的普通展示资源或旧混合资源表，不转换旧版本快照。


### 评论线程与回复通知

`0003_community.sql` 直接定义评论 `root_id` 与 `parent_id`，`0009_functions_triggers.sql` 从首次写入起校验根关系、同校同帖、循环与 1024 层上限，不提供历史链回填。

版本 14 快照包含评论根关系与 `comment_notification_deliveries`，恢复时一并保留通知去重证据；不转换旧格式或补发历史通知。

账号消息快照保留 scope 和经过白名单处理的非敏感结果 payload；不导出换校证明材料或私密申请详情，结果记录不依赖原申请详情页。只接受版本 14 的同版本完整快照。
