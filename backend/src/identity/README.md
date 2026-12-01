# 身份与会话

状态：已实现并在 bootstrap/http 装配。运行和验收见 根 README.md 与 docs/runbooks/migration.md。

职责：管理员、社区用户、会话、平台身份交换及认证策略。

约束：学校权限由 schools 配合；业务写入接入前必须完成会话、CSRF 与 Origin 校验。

新设/重置密码的字节长度规则位于 `domain/password.rs`；Argon2 哈希、盐生成及验证属于 `south/adapter/password.rs`，通过 `south/port::PasswordEngine` 注入应用服务，由 `bootstrap` 选择实现。保留原算法参数与哈希编码，登录校验仍运行于阻塞池，不额外应用新设密码规则。学校有效性检查通过 schools 应用能力执行，HTTP 不直接构造仓储。

后台主动登录通过独立账号查询区分 `user_not_found`（用户不存在）、`invalid_credentials`（用户名或密码错误）和 `account_unavailable`（停用或不具备后台登录资格），不改变其他认证入口的 `unauthorized` 含义。明确提示用户不存在会暴露用户名是否注册，按当前产品要求保留，并继续执行登录限流（429 `rate_limited`）。密码哈希损坏、校验执行异常或数据库故障返回服务错误，不归类为密码错误。共享错误 fixture 位于 `api-contract/fixtures/admin-login-errors.json`。

模块边界：

- domain/：领域对象、约束与状态转换，不依赖 Axum/SQLx。
- north/local/：用例编排与事务边界。
- north/remote/：路由、DTO 与身份提取，不写 SQL。
- south/port/：仓储与外部能力接口。
- south/adapter/postgres/：SQL 与行转换。

业务与权限回归位于 backend/tests/forum_database.rs 与 forum_boundary.rs，共享 client 位于 api-contract/src/modules/business。
