# 运营能力

`domain/services.rs` 是服务展示能力的显式导出门面，按 target、shortcut、catalog、cooperation、marketing、metrics、command 与公共校验组织模型和规则，不改变现有 `ServiceCommand` 协议。

`north/remote/services` 对齐管理、展示目录、学校覆盖、指标、报表和营销协议。应用服务通过 `south/port` 编排，具体 PostgreSQL repository 由 `bootstrap` 装配，不在 HTTP handler 内构造。

`south/adapter/postgres/services.rs` 保留共享锁定顺序与穷尽命令分发；能力子模块接收同一事务上下文，分别实现目标审核、资源管理、目录与素材、学校覆盖、指标、报表和营销。拆分不会为命令创建额外事务或提交，不改变跨能力原子性、授权或审计。

`backend/tests/operation_services/workflow.rs` 通过 `forum_database` 注册数据库回归；纯规则测试在 `domain/services/tests.rs`。本模块只负责现有运营展示能力，不引入目标群、群发任务、发送授权或设备概念。
