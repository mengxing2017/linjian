# Linjian

独立校园论坛，使用 Rust + Axum + PostgreSQL、React Web 和 uni-app Vue 3 微信小程序。论坛业务来自原项目，代码和依赖已复制到本仓库，原项目保持不变。

本项目包含：帖子与评论、点赞收藏关注、通知、举报反馈、媒体、审核、展示资源与屏蔽词、平台默认展示配置、学校管理、学校资料、学校成员与权限、小程序用户管理、后台账号管理及平台管理员管理。整个 `frontend/apps/miniapp/` 均为本项目的论坛客户端。

不包含微信群发送、手机设备、目标群或官方群发任务。论坛通过持久 Outbox 提供来源事件，发送运营仍在独立转发项目中预览并人工确认。

小程序注册、学校用户管理、封禁与权限隔离见 [小程序用户管理与登录](docs/guide/miniapp-users.md)。

学校资料、正常/隐藏状态、品牌图片和小程序三色主题见 [学校信息与主题配置](docs/guide/school-profiles.md)。

内容审核字段、全文展示与版本冲突处理见 [内容全文审核](docs/guide/content-review.md)。

小程序人工审核后的摘要与短链接准备、投递和恢复配置见 [小程序内容来源推送](docs/guide/miniapp-publication.md)。

运营中心的二维码、广告、客户配置和投诉反馈见 [运营中心](docs/guide/operations.md)。

全站与学校的内容、注册和活跃趋势及汇总导出见 [统计概览](docs/guide/business-statistics.md)。

## 目录

- `backend/`：独立 API、论坛数据库基线、Outbox 作业、只读快照导出及原子导入工具。
- `frontend/apps/web/`：社区及论坛管理后台。
- `frontend/apps/miniapp/`：完整微信小程序，独立构建并发布到微信平台。
- `api-contract/`：本仓库的 `@linjian/api-contract`，含平台中立 client 和共享 fixture。
- `docs/`：按 `runbooks/`（部署运维）、`guide/`（功能使用）、`references/`（开发参考）、`adr/`（架构决策）分类。

## 本地开发

预览文档：运行 `make docs-install`、`make docs`，访问 <http://127.0.0.1:22598/docs/>；仅需 Node.js 和 pnpm，无需启动业务服务。

环境版本由现有 `devbox.json` 固定。

后端本地编译还需 C/C++ 工具链与 CMake，用于静态构建 TurboJPEG；x86/x64 必须安装 NASM，构建启用 `require-simd`，避免无声退回慢速标量编码。NASM 已固定在 devbox，Docker 和后端 CI 的构建阶段也已安装，运行镜像不需要额外动态 JPEG 库。图片使用现成 fast_image_resize 加速等比例缩放，保持 4:4:4 色度和既有尺寸 / 质量 / 大小限制；更新处理库前排空正在上传的请求，新版支持按原摘要恢复旧版中断上传。

运行：

```sh
make install
devbox run -- make dev-embedded
make web-dev
```

Web 默认 `http://localhost:5173`；API 默认 `127.0.0.1:8080`。嵌入式开发入口创建随机端口与密码的临时 PostgreSQL 17，忽略外部数据库配置，退出删除数据；首次可能下载数据库程序。若与原项目同时开发，可设置独立端口，并将 `LINJIAN_ADMIN_WEB_ORIGIN`、`LINJIAN_BROWSER_ORIGINS`、`LINJIAN_BIND_ADDR`、`LINJIAN_DEV_API_UPSTREAM` 与 Vite 端口同步调整。

上传文件采用本地文件存储，配置只使用 `LINJIAN_MEDIA_*` 环境变量，无需 TOML 文件。`make dev-embedded` 默认写入系统临时目录下的 `linjian-media`（通常为 `/tmp/linjian-media`），可用 `LINJIAN_MEDIA_ROOT` 指定绝对目录。嵌入式数据库退出即删除，开发上传文件保留在临时目录，可在停止服务后手动清理。Docker 的 API 容器使用 `/data/media`，由独立 `media-data` 命名卷持久化；重建容器不丢失文件。数据库与文件卷须配套备份和恢复。上传大小、尺寸和清理期限见 `env.example`，修改后重启生效。

也可使用自己的独立数据库，设置 `LINJIAN_DATABASE_URL`、`LINJIAN_ADMIN_WEB_ORIGIN`、`LINJIAN_BROWSER_ORIGINS`（JSON 数组），本地 HTTP 还需 `LINJIAN_INSECURE_LOCAL_AUTH=true` 后运行 `devbox run -- make api-dev`。管理员创建使用 `cargo run --manifest-path backend/Cargo.toml --bin linjian-api -- --create-admin <username>`，密码从 stdin 读取。生产不启用开发账号引导。

浏览器 Cookie 名为 `linjian_session`，小程序长期会话使用 `linjian:miniapp:session:v2`，独立数据库保存会话及轮换刷新凭据；旧项目 Cookie 和会话不会迁入。有效期、撤销及内置静默再认证规则见[小程序用户管理与登录](docs/guide/miniapp-users.md)。

## 验证

```sh
make check-web
devbox run -- make check-backend
make check-miniapp
```

数据库联机集成测试只接受显式隔离地址，不读取生产连接：

```sh
LINJIAN_TEST_DATABASE_URL=postgresql://... devbox run -- make test-integration
# 或启动仅监听临时 Unix socket 的测试实例：
LINJIAN_POSTGRES_BIN=/path/to/postgresql17/bin devbox run -- python3 tools/test_database.py
# 不需要监听套接字的真实迁移与事务验证：
LINJIAN_POSTGRES_BIN=/path/to/postgresql17/bin python3 tools/test_migrations.py
```

联机测试创建随机 source/target schema，验证完整数据导入核对、权限、登录隔离、Origin/CSRF、历史不推送和发送路由不存在。测试无需启动转发服务。

## 部署

从配置到登录后台的完整步骤见 [Docker 构建与启动](docs/runbooks/docker-images.md)。

复制 `env.example` 到 `.env`，配置独立域名、数据库密码和平台应用凭据。执行 `docker compose --env-file .env config --quiet` 核对配置，再构建部署。Compose 只有 `web`、`api`、`postgres`，独立卷名称以 `linjian` 为前缀。Web 镜像仅构建 contract 和 Web，小程序不进入服务镜像。

生产部署由 HTTPS 域名终止访问；LINJIAN_ADMIN_WEB_ORIGIN 必须与实际管理浏览器 Origin 一致，并在 LINJIAN_BROWSER_ORIGINS JSON 数组中显式声明。默认宿主机端口为 8091/8444，可由现有反向代理转发或显式设置为域名对应的 80/443。API 和 PostgreSQL 不映射公共宿主机端口。

小程序：填写 `frontend/apps/miniapp/src/manifest.json` 的 AppID，设置其 `.env.example` 中的 HTTPS API 域名为独立论坛地址，执行 `make check-miniapp`。用微信开发者工具导入 `frontend/apps/miniapp/dist/build/mp-weixin`；发布前配置微信平台合法请求域名。AppSecret 仅设置在后端，不进入 VITE_* 或构建产物。

## HTTP 准入与回滚

`LINJIAN_HTTP_ADMISSION_MODE` 默认 `bounded`：普通读取 32 执行 + 128 额外驻留、排队至多 150ms；普通写入 16 + 284、1500ms；其他普通请求 16 + 16、100ms。普通类合计最多 64 执行、492 驻留，排队计入原请求期限；响应体保持许可至结束 / 出错 / 释放，并在消费时检查总期限。它不限制操作系统所有 socket 缓冲，也不保证不再被轮询的响应体可自行释放；代理慢连接和写超时仍需独立配置。

`immediate` 保持同样的分类执行数，但关闭额外驻留和等待，用于手动 A/B；`legacy` 恢复普通共享 64 槽立即拒绝，用于回滚分类 / 排队策略。两种模式均保留新增期限保护与已有安全、图片和数据库修复。非法或空值启动报错。修改 `.env` 后须重新创建 API 容器使环境生效，不提供热更新。

登录 8、其他上传 4、重任务 2 及图片上传/租约流程共享 100 的配额不变。纯文本和带图创建帖子都进入普通写入有界队列，不再占图片流程池。队列复用 Tower Buffer / LoadShed，执行许可由薄适配交给响应体持有，避免标准 handler 并发限制过早释放许可。过载 / 排队到期仍返回原 JSON:API 429 和 `Retry-After: 1`，不自动重试。

上述性能配置均可不设置，原生启动、Compose 与本机探测自动使用相同推荐默认值，不要求填写新参数。默认写入采用本轮 Release 的 300 用户短测通过档位，并非所有环境下的绝对最优或正式容量保证。三类队列可用 `LINJIAN_HTTP_{READ|WRITE|OTHER}_ACTIVE`、`_QUEUE_CAPACITY`、`_QUEUE_WAIT_MS` 分别覆盖执行数（1～64）、额外驻留（0～8192）与最长等待（0～2000ms）；0 额外驻留或 0 等待关闭排队。只有受控调优时才需设置；不要将不使用的变量写成空值或非法值。`immediate` 关闭等待，`legacy` 使用共享 64 槽；两者不恢复发帖的旧媒体分类。

PG 主池默认 10，合法上限 50；`LINJIAN_DATABASE_INSTANCE_COUNT`（默认 1）×单池上限 + `LINJIAN_DATABASE_RESERVED_CONNECTIONS`（默认 2）不得超过 `LINJIAN_DATABASE_CONNECTION_BUDGET`（默认 50，最大 50）。实例数及池外后台/运维连接须按部署实际申报，配置校验不是分布式连接配额；共享 PG 可另由运维设置独立数据库角色的连接限制。增加池先比较 20 / 30，不修改 PG 全局上限。`LINJIAN_DATABASE_ACQUIRE_TIMEOUT_MS` 默认 1000ms，范围 100～3000ms；请求内事务开始还受剩余请求期限约束。

`LINJIAN_METRICS_BIND_ADDR=127.0.0.1:9090` 可显式启用 Prometheus 指标，默认未设置/空值关闭，仅允许回环绑定，不添加公网端口。SQLx 获取连接耗时从框架事件采集，不依赖高流量请求日志；事务阶段与按模板路由的完整/成功响应时延分别记录。事务获取包含 SQLx 存活探测/新建连接，不可全部解释成池排队。以上改造不是 5000 读取 / 300 写入已达标声明；手动验证入口见 `tools/performance/README.md`。

## 迁移与推送

[迁移操作说明](docs/runbooks/migration.md)提供快照导出、空库导入、媒体和权限核对、最终切换及回退步骤。快照包含密码哈希和媒体，文件权限为 0600，不能提交到仓库。

Outbox 在帖子事务中生成事件，后台每 5 秒扫描，失败指数退避并持久保留。接收端未就绪时将 `LINJIAN_WEKEEPER_ORIGIN`、`LINJIAN_WEKEEPER_KEY_ID`、`LINJIAN_WEKEEPER_SECRET` 全部留空，论坛正常运行。填写三项并重建 API 后，在“WeKeeper 连接”验证配置、绑定学校路由；secret 只保存在后端部署配置，不入库，不需要本地加密主密钥。详见 [WeKeeper 部署配置](docs/runbooks/wekeeper-configuration.md)。接入后在管理后台“来源发件记录”查看收件与发送摘要、重试原事件。来源密钥不等于发送授权。

协议、请求头及跨语言签名向量见 [来源推送协议](docs/references/source-protocol.md)。

### 多端地址与认证

管理 Web 使用本项目账号和 host-only Cookie；小程序使用独立 Bearer 会话，不集成企业微信通讯录、群消息或成员身份。管理登录仅接受管理入口来源，公众号/H5 来源不会获得管理登录权限。

- `LINJIAN_ADMIN_WEB_ORIGIN`：管理入口；`LINJIAN_BROWSER_ORIGINS`：与启用的管理/H5/社区入口一致的 JSON 数组。未配置管理入口时关闭管理登录，生产不回退 localhost。
- `LINJIAN_API_PUBLIC_ORIGIN`：小程序等原生客户端的 API 目标，使用 `LINJIAN_API_LISTEN` 配置 API-only 网关站点；不作为浏览器可信来源。
- 小程序构建使用 `VITE_LINJIAN_API_BASE_URL`；Web 本地代理使用 `LINJIAN_DEV_API_UPSTREAM`。两者均不携带任何微信密钥。
- `LINJIAN_OFFICIAL_ACCOUNT_WEB_ORIGIN`、`LINJIAN_COMMUNITY_WEB_ORIGIN` 为可选内容入口声明；配置地址本身不实现公众号登录，也不新增用户权限。

默认浏览器同源代理 `/api`，不启用跨域凭据访问。公众号网页授权和跨 Origin 直连 API 是独立条件实施项，当前不声明支持。公众号菜单直接进入小程序可沿用现有小程序登录。若部署 H5，其页面、身份及用户学校权限需一并实现，不将管理 SPA 作为用户 H5 的替代。

自备数据库本地示例：`LINJIAN_ADMIN_WEB_ORIGIN=http://localhost:5173`、`LINJIAN_BROWSER_ORIGINS='["http://localhost:5173"]'`、`LINJIAN_INSECURE_LOCAL_AUTH=true`。生产 origin 仅接受 HTTPS，不带末尾斜杠、路径、query 或 fragment。不同开发端口分别声明。所有旧地址参数直接移除，不提供回退。
