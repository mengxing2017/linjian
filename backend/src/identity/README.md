# 身份与会话

状态：已实现并在 bootstrap/http 装配。运行和验收见 根 README.md 与 docs/runbooks/migration.md。

职责：管理员、社区用户、会话、平台身份交换及认证策略。

约束：学校权限由 schools 配合；业务写入接入前必须完成会话、CSRF 与 Origin 校验。

新设/重置密码的字节长度规则位于 `domain/password.rs`；Argon2 哈希、盐生成及验证属于 `south/adapter/password.rs`，通过 `south/port::PasswordEngine` 注入应用服务，由 `bootstrap` 选择实现。保留原算法参数与哈希编码，登录校验仍运行于阻塞池，不额外应用新设密码规则。学校有效性检查通过 schools 应用能力执行，HTTP 不直接构造仓储。

密码哈希和校验统一经 `north/local/passwords.rs` 在阻塞池运行，创建账号、重置密码不再阻塞异步工作线程。每个应用实例共享并发额度，按可用 CPU 数限制为 1–4 个密码任务；8G4C 环境最多 4 个任务，保持 Argon2 参数不变。额度在提交阻塞任务前获取，饱和直接返回 429 `rate_limited` 与 `Retry-After: 1`，不无限排队；HTTP 请求取消后，额度仍由实际运行的阻塞任务持有直至完成。

后台登录记录 `admin_login` 的 `throttle`、`account_lookup`、`password_verify`、`session_create` 阶段、耗时与结果，不记录用户名、密码、哈希、验证码或会话凭据。数据库错误另记录 SQLSTATE、连接池超时/关闭及 IO/TLS 分类，不记录可能含行数据的数据库错误正文。前端的“登录服务暂时不可用”是所有 5xx 的兜底提示，不能据此判定服务器内存不足；须结合阶段日志、HTTP 状态与反向代理日志定位。连接池超时应先检查连接占用及长事务，不应盲目扩容连接池；`password_verify` 不可用应检查损坏或不支持的哈希与阻塞任务异常。429 后需重新获取验证码再试；已有 5xx 应先排查实际原因，不能通过降低密码安全参数掩盖。

后台主动登录通过独立账号查询区分 `user_not_found`（用户不存在）、`invalid_credentials`（用户名或密码错误）和 `account_unavailable`（停用或不具备后台登录资格），不改变其他认证入口的 `unauthorized` 含义。明确提示用户不存在会暴露用户名是否注册，按当前产品要求保留，并继续执行登录限流（429 `rate_limited`）。密码哈希损坏、校验执行异常或数据库故障返回服务错误，不归类为密码错误。共享错误 fixture 位于 `api-contract/fixtures/admin-login-errors.json`。

管理员账号密码登录强制图片验证码：先通过 `POST /api/v1/auth/admin-login-captchas` 获取 JSON:API 图片挑战，再在 `POST /api/v1/auth/sessions` 的 `sessions.attributes` 中提交 `username`、`password`、`captcha_id`、`captcha_code`。两条匿名路由均校验管理员 Origin、限制请求体为 4 KiB 并设置 `no-store`；挑战不建立登录态，不经过账号隐私投影。四位 ASCII 答案忽略大小写，120 秒有效；只在有界进程内存中暂存随机 ID、答案、Origin 和过期时间，持锁原子取出并删除。消费不依赖数据库事务，答错、缺少答案、密码错误和后续登录事务失败都不能复用挑战。验证码失败不查询账号、不验证密码、不累计账号失败次数。

无需验证码密钥、HMAC、数据库表或 Redis。重启使未完成挑战失效，不撤销既有会话。单实例直接使用；多实例必须将获取验证码和提交登录固定路由到同一实例，否则需另行引入共享短期状态。图片即时生成，仅作为响应返回前端，生成与响应缓冲区随后释放，不放入状态缓存或数据库。图片由本地原创位图字模生成，不依赖宿主字体、远端服务或明文 SVG。绘图通过阻塞池执行，每实例最多 4 个任务，无无界排队。

每实例内存限流：每来源地址发图/登录各 30 次/分钟、实例总发图 1000 次/分钟，仍保留用户名 10 次失败/15 分钟。来源地址复用 `LINJIAN_TRUSTED_PROXY_IPS` 的明确 IP 信任链规则；没有真实 socket peer 的嵌入式 router 请求按 `unknown-peer` 合并限流，不信任其转发头。限流响应提供剩余窗口的 `Retry-After`。状态最多 4096 条挑战、8192 个限流键，容量耗尽拒绝新条目；限流记录仅在内存短暂保留来源地址。操作时清理过期状态，后台每 60 秒再次清理，校验使用单调时钟且不依赖清理完成。没有新增表或快照数据。

`captcha_required`、`captcha_invalid`、`captcha_expired` 均为 422；不会触发浏览器全局 401 会话失效。验证码不是 MFA，不能阻止人工代答或消除账号枚举。密码重置使用独立 DTO，不需要验证码；小程序认证和后台密码二次确认不受影响。

模块边界：

- domain/：领域对象、约束与状态转换，不依赖 Axum/SQLx。
- north/local/：用例编排与事务边界。
- north/remote/：路由、DTO 与身份提取，不写 SQL。
- south/port/：仓储与外部能力接口。
- south/adapter/postgres/：SQL 与行转换。

业务与权限回归位于 backend/tests/forum_database.rs 与 forum_boundary.rs，共享 client 位于 api-contract/src/modules/business。
