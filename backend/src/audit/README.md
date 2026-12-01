# 操作审计

状态：已实现并在 bootstrap/http 装配。运行和验收见 根 README.md 与 docs/runbooks/migration.md。

职责：身份、学校、操作对象、结果及请求关联的不可变操作记录。

约束：审计查询仅对平台管理员开放，不属于学校可配置权限；学校管理员和运营不得访问。不得记录密码、token、Cookie 或不必要的完整用户正文。

模块边界：

- `north/local.rs`：查询用例，检查平台管理员身份及分页后调用查询端口。
- `north/remote.rs`：路由、身份及参数提取、JSON:API 输出，不读取连接池。
- `south/port.rs`：`AuditQueryStore` 查询契约。
- `south/adapter/postgres.rs`：查询 SQL 与 `record` 事务写入辅助函数。

审计写入由业务 PostgreSQL adapter 显式调用 `audit::south::adapter::postgres::record`，复用调用方事务，不新开连接或提交，不在 domain/port 暴露 SQLx 类型。它是同库基础设施协作边界，不是跨领域应用服务调用；查询返回形状保持现行 JSON 读模型，不为分层虚构新的聚合。

`bootstrap` 装配查询仓储及应用服务。权限与分页单元测试位于 `north/local.rs`，HTTP 学校范围与事务回滚回归位于 `backend/tests/audit/queries.rs`，由 `forum_database` 测试目标注册。
