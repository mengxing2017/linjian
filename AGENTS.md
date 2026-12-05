# Linjian

独立论坛项目，包含 Rust API、React Web 管理后台、uni-app Vue 3 小程序及本项目的 `@linjian/api-contract`。

- 全部论坛功能、学校管理与学校资料、学校成员与权限、后台账号管理、整个小程序均在本项目实现。
- 不修改 `../wekeeper`；不依赖其源码、工作区、数据库、登录会话或运行服务。
- 不引入手机、目标群、官方群发或发送设备模块。Outbox 是来源推送，不产生发送任务或发送授权。
- Rust 保留 domain、north/local、north/remote、south/port、south/adapter 分层；HTTP 不写 SQL。
- 论坛新库只执行 `backend/migrations/` 中的独立基线与后续 forward-only migration。
- Web 与小程序独立构建，禁止互相 import。只在 feature 的 api/index.ts、api/client.ts、api/contract.ts 引用 contract；index 仅导出，应用层统一装配共享 client。
- JSON:API 接口同步维护 Rust 序列化、TypeScript client 与 fixture。保留学校边界、权限、Origin 与 CSRF 校验。
- 浏览器 Cookie、缓存、小程序存储键及环境变量使用 linjian 独立命名空间；不复用旧会话或来源密钥。
- 来源凭据只在后端。正文变更与 Outbox 在同一事务提交；不因浏览、点赞或计数变化推送。接收端故障不影响论坛写入。
- 数据库测试只接受 `LINJIAN_TEST_DATABASE_URL`，无生产地址回退。迁移工具源连接只读，目标必须为空的独立 Linjian 库。
- 研发验收与发布检查不进入业务运行门禁。

验证：`make check-web`、`devbox run -- make check-backend`；隔离数据库执行 `make test-integration`。

## 按改动范围验证

- 开始验证前，先检查本次任务的改动文件及依赖影响，说明要验证的范围；不默认运行整个仓库的检查。
- 仅修改 `frontend/apps/web/`，且未影响小程序、后端或共享依赖时，只验证 Web，不跑小程序和后端。
- 仅修改 `frontend/apps/miniapp/`，且未影响 Web、后端或共享依赖时，只验证小程序，不跑 Web 和后端。
- 修改 `backend/` 时，运行后端相关验证，并检查对两端的影响；接口、序列化、权限、查询可见性或其他两端可观察行为变化时，补跑受影响端的相关测试。仅后端内部实现或测试变化，且确认不影响前端行为时，可跳过两端验证，并说明依据。
- 修改 `api-contract/`、共享包、共享工具、工作区配置或锁文件时，按实际依赖关系验证受影响端；无法确认影响边界时，扩大到两端。
- 仅修改文档、`report/` 或代理规则，且未改变可执行代码或构建配置时，不跑应用测试或构建。
- 优先运行改动功能的定向测试，再按风险补充受影响端的类型检查、lint、完整测试和构建；同一代码状态下已经通过的验证不重复执行，不并发启动相同测试套件。
- `make check-web` 当前包含 Web、小程序及共享检查，不能用于 Web 单端验证。Web 单端使用 `pnpm --dir frontend --filter @linjian/web <typecheck|lint|test|build>`；小程序单端使用 `make check-miniapp` 或 `pnpm --dir frontend --filter @linjian/miniapp <typecheck|lint|test|build>`；定向测试使用对应包的 `exec vitest run <测试文件>`。
- 用户明确要求全量验收，或执行发布检查时，再运行全量验证；最终说明实际执行和跳过的检查及原因，不把未执行的检查描述为通过。
