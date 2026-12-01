# 运营能力

`domain/services.rs` 是服务展示能力的显式导出门面，按 target、shortcut、catalog、cooperation、marketing、metrics、command 与公共校验组织模型和规则。管理与展示 JSON:API 协议保持不变，二进制素材读取独立使用 `south/port::MediaRequest` 与 `domain::Media`，不经过 JSON 数字数组中转。

`north/remote/services` 对齐管理、展示目录、学校覆盖、指标、报表和营销协议。应用服务通过 `south/port` 编排，具体 PostgreSQL repository 由 `bootstrap` 装配，不在 HTTP handler 内构造。

`south/adapter/postgres/services.rs` 保留共享锁定顺序与穷尽命令分发；能力子模块接收同一事务上下文，分别实现目标审核、资源管理、目录与素材、学校覆盖、指标、报表和营销。拆分不会为命令创建额外事务或提交，不改变跨能力原子性、授权或审计。

`backend/tests/operation_services/workflow.rs` 通过 `forum_database` 注册数据库回归；纯规则测试在 `domain/services/tests.rs`。本模块只负责现有运营展示能力，不引入目标群、群发任务、发送授权或设备概念。

素材下载通过 `Store::download` 完成两次短事务授权：读取元数据后提交，在事务外校验并读取文件，返回前复核当前成员/会话、配置启停、服务版本及素材元数据。下载期间不占用授权事务或嵌套申请数据库连接；读取保护使用兼容的共享行锁，与账号、学校等写入互斥，写命令仍保留原有写锁。HTTP 保持二进制 MIME、`private, no-store` 与 `nosniff`，不公开私有素材。调试日志记录授权耗时、连接池等待、下载耗时及字节数，不记录图片或凭据。
