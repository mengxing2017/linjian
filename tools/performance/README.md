# 小程序 API 性能测试（仅手动执行）

目标和指标见 `report/8G4C服务器性能测试方案.md`：5000 个小程序用户读、300 个小程序用户纯文本写，不测试图片或 Web 管理后台并发。此目录不接入 Makefile、CI、Cargo 普通测试或前端测试入口。

## P04 摘要投影对照

显式执行 `performance_fixture inspect --fixture-id <fixture_id> --plans` 时，同时输出 `post_list_plan` 与 `post_summaries_plan`，使用同一个夹具账号、学校和分页参数执行 PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON)`。仍需本工具原有的性能开关、独立测试库确认与夹具标记；普通检查或启动不会采集计划。`ANALYZE` 会真实执行查询，不对未经确认的现有业务库运行。

两份计划是完整列表 SQL 与专用摘要 SQL 的数据库侧对照，不包含鉴权、成员状态查询、批量点赞、Rust 文本算法或统一隐私投影，也不是旧/新 HTTP 容量对照。比较时需预热、交替执行并保留多轮结果；5000 读取 VU 正式验收仍使用原读取场景。当前 A 级专用摘要查询保留内部正文以复用既有 Unicode 摘录和无标题显示算法，尚未消除正文传输；不得据此宣称 B 级有界文本投影已完成。

## P02 学校锁对照

夹具新增 `--school-distribution hotspot|balanced|single`，默认保留原来的 70% 热校分布；`balanced` 将用户均分至 10 校，`single` 将用户放在同一学校。`prepare` / `local` 及 `local_probe.py` 均支持该选项，实际值写入 `target.json`。例如使用 `--users 300 --school-distribution balanced` 构造 10 校各 30 人，单校对照改为 `single`，无需复用账号。诊断结果不得代替独立压测机的正式 8G4C 验收。

修复前后保持相同数据库池、P01 准入配置、学校审核和来源绑定状态，分别运行 `write-single-school`、`write-posts-300`、`write-comments-300`、`write-hotspot`、`mixed-5300`。跨校场景由独立 fixture 的用户学校分布决定；使用 10 校各 30 个不同用户，不把单校筛选后的少量账号重复当作 300 用户。保留平台期与三波同步突发的独立结果，429 不自动重试。

数据库 `sample` 在手动压测观测中附带同库阻塞链：事务 / 查询开始时间、等待类型、阻塞 PID、锁模式、关系、tuple、transactionid 与 waitstart。`blocking_chain_total` 超过 `blocking_chain_limit`（64）表示明细截断；不是完整锁图。采样不记录 SQL 原文或绑定值，`query_id` 可能为空，需结合专用数据库锁等待日志及业务请求标识定位；每 5 秒采样不能量化短暂等待或精确持锁时间。`ungranted_locks` 仅统计本库会话，不将全实例其他系统的锁等待归因本项目。事务阶段的精确耗时需另行受控跟踪，不用采样总和伪造学校锁占比。

以上仍是显式手动性能入口，不进入默认测试、CI 或应用启动。确定性数据库并发回归在 `backend/tests/write_locking/`，仅通过明确设置的 `LINJIAN_TEST_DATABASE_URL` 手动启用。

## 工具与运行前提

- Python 3 标准库、官方 k6（本次使用 2.4.0）、项目 Rust 工具链。
- 先显式执行 `devbox run -- cargo build --locked --release --manifest-path backend/Cargo.toml --example performance_fixture`。不改变锁文件或项目运行依赖；k6 自行安装到本机工具目录，不加入前端 workspace。
- 正式验收使用独立 8GiB / 4 vCPU 被测机和独立压测机，通过实际 HTTPS API 入口请求。服务器需保留现有准入、权限、文本校验、审计及后台 worker。
- `performance_fixture prepare` 只接受显式的 `LINJIAN_TEST_DATABASE_URL`，URL 中的库名必须以 `linjian_perf_` 开头，并与 `LINJIAN_PERF_CONFIRM_TARGET` 完全一致。数据库必须为空；不清表、不恢复到其他数据库、不读取生产 `.env`。
- 工具在独立数据库创建 `linjian_perf_fixture` 随机标记和夹具清单表，不修改业务 migration。新建 10 所学校、独立普通账号 / 小程序身份 / 成员关系，按既有凭据签发实现创建各自会话。现有发帖 / 评论要求完成验证，因此只在夹具中用每次随机测试密钥加密合成验证资料，不请求外部服务，不新增业务模块或鉴权后门。
- 凭据目录为 0700，凭据文件 0600，不能提交、共享或附在报告里。会话已接近到期时入口拒绝执行；长稳测试按真实小程序刷新接口在到期前 15 分钟更新凭据，单列为 `miniapp-session-refresh`，不计入业务 TPS，失败不重试并中止测试。每个 VU 独立刷新，凭据不跨 VU 共享。

## 本地临时库诊断

此模式自行启动并销毁临时 PostgreSQL、运行实际 release API 和全部正常 worker，忽略外部业务连接 / 来源配置，不会连接现有 Linjian 数据库。首次启动内嵌 PostgreSQL 可能下载 PostgreSQL 17。

```sh
LINJIAN_PERF_ENABLED=1 LINJIAN_PERF_CONFIRM_TARGET=linjian_perf_local \
python3 tools/performance/local_probe.py \
  --scenario write-300 --duration-seconds 30 \
  --k6 /path/to/k6 --output /tmp/linjian-performance
```

- 默认 5300 个不同账号、2000 帖子、10000 评论；每次启动都是新库。用 `--users`、`--posts`、`--comments` 显式扩大数据。
- 先以 `--read-vus 5 --write-vus 5` 冒烟，再逐步加压。`--read-vus` / `--write-vus` / `--duration-seconds` 仅诊断模式可改。
- 不模拟 TLS 或代理；压测机与 API / PG 在同机，资源未限制为 8G4C。因此不论退出码是否为零，容量结论始终为 `NOT_VERIFIED`。
- 默认保留进程继承的文件描述符上限，便于暴露环境问题；若软上限不足，可显式追加 `--nofile 65536`，仅提高本次诊断进程及其子进程的软上限，不修改系统 / Shell / 生产配置。监控记录 API 与压测进程的实际 FD 数量和软 / 硬上限。比较测试必须注明这一环境差异。
- 本地 CPU 核数、内存、swap、共享环境及短时数据集会影响结果，不能按核数或内存比例换算 8G4C 性能。
- 每 5 秒采样本机、API 进程树、压测进程树、数据库等待与计数器。压测进程 RSS 超过 4GiB 或本机可用内存低于 1GiB 时中止并在观测日志记录无效测试，不能将剩余样本判为通过。
- k6 使用共享凭据 / 学校样本，并显式设置 Go 堆软预算 `GOMEMLIMIT=3GiB`；这不等于服务器内存限制。保护中止优先请求优雅退出，20 秒后仍不退出才强制结束。若压缩指标未完整关闭，工具保留能读取的样本并标记 `metrics_stream_complete=false`，不能当作完整测试。

## 独立环境执行

### 429 / 连接效率诊断

`local_probe.py` 支持 `--write-active`（默认 16）、`--write-queue-capacity`（284）、`--write-queue-wait-ms`（1500）、`--database-max-connections`（10，诊断上限 30）、`--database-acquire-timeout-ms`（1000）。不传参数就使用与 API / Compose 相同的推荐档位；这些覆盖项仅供诊断调优。配置作为声明写入 manifest；它不代替观测。比较时固定构建、数据、负载与日志，只改变一个参数。

显式追加 `--metrics-port 18092` 后，API 仅回环导出 Prometheus，观测器每轮保存原始指标；请求采样失败会停止测试并判无效。指标包括按原因拒绝、驻留/执行、SQLx 获取连接耗时、池空闲/总数以及发帖/评论事务阶段；数据库 SQL/锁仍看单独采样。没有默认运行性能测试的新入口。

新 k6 指标用请求开始分钟归属 cohort，跨分钟完成不改变分母；`completion_windows` 仅表示按完成时间的吞吐。旧流缺少 `start_minute` 时只保留完整汇总并标记 `minute_cohorts_complete=false`，不伪造分钟成功率。`success_p95_ms` / `success_p99_ms` 与所有尝试延迟分开；`unfinished` 保留未完成请求，失败不从分母删除。

额外的 `--arrival-rate 100` 使用 k6 `constant-arrival-rate`，仅允许单类非突发诊断；VU 参数此时为发压端上限，不冒充已到达 300 / 5000 活跃 VU。输出 `dropped_iterations`，有调度丢失或尝试数不足即失败；不替换原闭环正式验收，不添加隐式重试或休眠。

示例仍需先设置本节前述两个显式压测确认变量；这只是本机诊断，不是正式容量验收：

```sh
python3 tools/performance/local_probe.py --scenario write-300 \
  --users 300 --posts 200 --comments 200 --school-distribution single \
  --duration-seconds 15 --nofile 65536 --metrics-port 18092 \
  --k6 /path/to/k6 --output /tmp/linjian-429-diagnostic
```

正式 8G4C 目标未通过前不得只按 429 降低宣布成功；后台、专用会话锁和观察连接同样计入数据库预算。本次不透明接入 PgBouncer 事务池，不引入普遍写重试或新幂等协议。

### P03 主池与后台工作观测

不新增必填配置。默认仍为 SQLx 单主池 10 连接、全局后台 2 个任务/阶段；统计采集也经过同一后台预算。它限制任务，不承诺严格预留 8 个前台连接。正式比较 10 / 20 / 30 连接时，仍需先证明连接获取是主要瓶颈，并核算实例数、观察器和池外连接，总预算不超过 50。

沿用显式开启的回环指标出口，新增以下有限标签指标；不暴露账号、学校、正文、Token 或 SQL 参数：

| 指标 | 用途与边界 |
| --- | --- |
| `linjian_database_acquire_workload_seconds{workload}` | SQLx 成功获取事件；包含建连/探活，并非纯队列等待 |
| `linjian_database_pool_requests_total{operation,workload,result}`、`linjian_database_pool_request_seconds` | 显式 `database::acquire/begin` 的成功、timeout、deadline、closed、failed、cancelled；不覆盖所有隐式 pool 查询失败；begin 包含开启事务 |
| `linjian_database_observed_leases{kind,workload}`、`linjian_database_observed_hold_seconds` | 鉴权、发帖、评论、统计 flush、文件锁的关键 Rust 借出作用域；不是全池精确借出计数，也不包含 SQLx 异步归还/回滚/关闭的尾部耗时 |
| `linjian_database_stage_workload_seconds{stage,workload}` | 既有事务阶段按 auth/read/write/background/collector 等分类；独立分位数不能相减或相除当耗时占比 |
| `linjian_background_jobs{job,state}`、`linjian_background_wait_seconds{job}` | 同一后台预算下等待/执行数量、已获准任务的等待耗时；取消等待另见结果计数 |
| `linjian_background_execution_seconds{job,result}`、`linjian_background_results_total{job,result}` | 执行阶段耗时及 success/failed/cancelled；外部调用仍可能占任务许可，不代表期间一直持有数据库事务 |
| `linjian_statistics_activity_queue{state}`、`linjian_statistics_activity_queued_oldest_seconds` | queued / in_flight 同计容量，最老年龄只计算 queued；每秒采样，等待预算时也能观察 |
| `linjian_statistics_activity_batch_events`、`linjian_statistics_activity_flush_failures_total`、`linjian_statistics_activity_dropped_total{reason}`、`linjian_statistics_activity_failure_sequence` | 批次规模、失败尝试、容量溢出/重试耗尽丢弃及覆盖缺口序号；不是完整性已恢复的证明 |

统计采集等待许可前不 drain、不借连接；重试间隔释放许可，取消时将未结算批次恢复到队首。重试耗尽仍按原语义记录覆盖缺口，不无限重试。队列依然是内存队列，不承诺进程退出后的持久性。PG active/idle/lock wait、事务年龄和池 size/idle 仍需同时观察，单个新指标不足以宣布瓶颈消除。

推荐默认档位在本机 Release 的 300 独立用户、单校发帖 15 秒诊断中，3608 次均成功，成功 p95 1440ms / p99 1496ms，账本一致；不是 8G4C 容量验收。不需要启用容量覆盖文件才能获得这些默认值。若复现本轮原保守配置失败基线，必须显式传 `--write-queue-capacity 64 --write-queue-wait-ms 250`，不能将历史默认与现在默认混淆。对比与剩余风险见 `report/429框架化修复实施与验证记录.md`。

在独立测试实例上创建一个空库，人工核对数据库实例、权限和 API 实际配置。以下均为示例，目标需明确替换。

```sh
export LINJIAN_PERF_ENABLED=1
export LINJIAN_PERF_CONFIRM_TARGET=linjian_perf_acceptance
export LINJIAN_TEST_DATABASE_URL='postgresql://test-user:password@isolated-host/linjian_perf_acceptance'
export LINJIAN_PERF_BASE_URL='https://perf-api.example.invalid'

backend/target/release/examples/performance_fixture prepare \
  --output /tmp/linjian-perf-fixture \
  --base-url "$LINJIAN_PERF_BASE_URL"

python3 tools/performance/run.py --scenario read-5000 \
  --run-id perf-20261208-r01 \
  --target-file /tmp/linjian-perf-fixture/target.json \
  --credentials-file /tmp/linjian-perf-fixture/credentials.json \
  --environment-evidence /tmp/linjian-perf-environment.json \
  --server-fd-snapshot /tmp/linjian-server-fd/snapshot.json \
  --server-fd-observations /tmp/linjian-server-fd/observations.ndjson \
  --server-resource-observations /tmp/linjian-server-resources.ndjson \
  --output /tmp/linjian-performance
```

`target.json` 是人工批准的精确目标清单，不接受其他 URL、路径、用户名或查询参数；还会连接测试库核对随机夹具标记。负载开始前用夹具凭据核对 API 返回的普通用户及绑定学校，拒绝重定向，并检查非法 Token 和跨校读取被拒绝，避免仅凭健康检查误压其他服务。正式模式拒绝 HTTP、不足的数据规模和不符合以下声明的环境证据：

```json
{
  "server_vcpu": 4,
  "server_ram_gib": 8,
  "dedicated_server": true,
  "separate_generator": true,
  "server_nofile_soft": 65536,
  "fd_extra_roles": [],
  "server_identity": "填写实际独立服务器标识",
  "configuration_evidence": "填写配置快照与资源观测文件位置"
}
```

这份声明不等于自动验证硬件、网络或目标 API 的数据库配置；必须附实际证据人工核对。正式运行还要求服务器与压测进程的 FD 软上限至少为 `2 × 场景最大 VU + 1024`，不足时拒绝发压，不自动调高。远程服务器的主机 / 容器 / 代理指标由服务器端另外采集，脚本自身 `/proc` 数据只属于运行脚本的机器，不能冒充远端观测。`--server-pid` 也仅能监控本机进程。

### 进程句柄证据与共享数据库预算

基础 Compose 为 API、Caddy（服务名 `web`）显式配置 nofile soft / hard 65536；容量覆盖文件继承，不改 PostgreSQL 的句柄限制。更改后需重新创建对应容器，再核查实际服务 PID，不以容器内新 Shell 的 `ulimit` 代替。`web` 在此只作为小程序 API 入口代理，不发 Web 管理页面并发请求。

正式模式现在必须附上真实服务端快照和连续观测，单独声明 `server_nofile_soft` 不再足够。在服务所在 Linux 主机显式启动只读采集器，参数必须是当前部署的实际容器名，而不是示例名称：

```sh
LINJIAN_PERF_ENABLED=1 python3 tools/performance/fd_probe.py \
  --server-identity perf-server-01 --output /tmp/linjian-server-fd \
  --container api=actual-api-container \
  --container proxy=actual-caddy-container \
  --container database=actual-postgres-container
```

- `server_identity` 必须与环境证据一致。普通进程使用 `--process ROLE=PID`；有可靠 PID 文件时使用 `--pid-file ROLE=/path/to/service.pid`。容器和 PID 文件每轮重新解析，静态 PID 复用会报错；记录启动 ticks、host boot ID 和进程树。目标服务在压测中重启会使验收无效，而不是悄悄将新 PID 当原服务继续计分。
- 采集器输出权限为 0700 目录 / 0600 文件，只读取 FD 类型与所属 socket 的 TCP 状态，不输出 FD 链接目标、SQL、口令或容器环境。输出目录必须新建；无权限、服务停止、采集不完整明确标错。`--once` 仅做只读核验，不足以代替整轮持续证据。
- 由人员提供受控共享证据目录或外部同步，将输出送到独立压测机；工具不连接 SSH、不接受远端任意命令。建议同步间隔不超过 5 秒，更新文件使用原子替换。初始快照最多 60 秒，连续观测最新完整样本最多 15 秒，二者服务器和服务启动身份必须一致。时钟需同步；采集器保持运行至负载结束并继续观测回落。
- 必须覆盖 `api`、`proxy`、`database`。如另有外层代理，在 `fd_extra_roles` 声明角色（例如 `edge-proxy`）并增加对应采集参数；不能省略后仍称链路全部核验。当前单份快照只覆盖一台 Linux 主机；跨主机数据库 / 外层代理需人工补充各机观测，本工具不支持跨主机证据合并，未覆盖时不得宣称正式链路验收完成。
- API、代理和压测端按实际场景最大 VU 总数计算 `2 × VU + 1024` 门槛，混合场景为 11624，过载阶段会更高。每个 API 根进程的实测限制还要与 `server_nofile_soft` 一致；PG 仅核验真实软 / 硬限制、使用率和采样完整性，**不套用该 VU 门槛，也不要求提高 PG nofile**。
- 监控每 5 秒记录本地发压进程，以及来自服务端的最新样本；FD 使用率达到 70% 告警，85% 优雅中止。内存不足、证据过期 / 缺失、采样失败或服务重启同样标为无效；优雅中止 20 秒仍未退出才强制结束。无限限制不计算比例，采集错误不计作 0。
- 保持 API 主池默认 10。不因 FD 修复增加池或 PostgreSQL 全局连接数；只有确认池等待是瓶颈后才考虑 30，Linjian 各 API 副本的主池总预算不超过 50。还需为观察连接、后台工具、其他系统及数据库管理预留连接。容量覆盖中的 `max_connections=40` 仅适合按该预算规划的独立 PG；共享集群不能照搬它或未经核算就升到 30 个池连接。
- PostgreSQL `max_connections`、每进程文件使用和系统 nofile 是不同资源。池够不够依据池等待、事务时间、数据库锁与其他系统峰值，不以“用户数 = 数据库连接数”估算。响应丢失后的已提交写入仍需单独核对；本次不新增发帖 / 评论幂等契约，不引入自动重试。

### 场景

| 场景 | 负载 |
| --- | --- |
| `read-5000` | 摘要 50%、详情 30%、评论线程 15%、互动状态 5% |
| `write-300` | 纯文本新帖 70%、评论 30% |
| `write-posts-300` / `write-comments-300` | 全部发帖 / 全部评论 |
| `mixed-5300` | 5000 读 + 300 写，账号独立，正式平台期对齐 |
| `read-burst` / `write-burst` | 5000 读 / 300 写，统一屏障后连续三波，每波独立指标；发出偏差超过 1 秒不满足同步突发要求 |
| `read-first-page-burst` | 5000 个同校账号读取相同的 10 条摘要首屏。分别以 `off`、`memory`、`hybrid` 运行并采集 `linjian_post_cache_reads_total`。本地夹具使用 `--school-distribution single` 和 `--post-cache-mode`。 |
| `read-single-school` / `write-single-school` | 过滤同一学校账号，账号不足立即拒绝，不重复账号凑并发 |
| `write-hotspot` | 评论集中到各校一个热点帖 |
| `soak` | 混合目标负载平台期两小时，保持会话刷新 |
| `overload` | 正式目标平台期后按 10% 增长，五个 3 分钟阶梯，超载样本单独标记 |
| `recovery` | 停写后 500 用户读，观察 10 分钟；须紧接同一服务器的目标负载后手工发起 |

主平台期无 sleep、无自动重试；每个 VU 一次只发一个业务请求。sleep 仅用于突发场景的统一时钟屏障。会话刷新是独立标记的额外真实负载。固定随机种子控制操作和文本长度分布，写入正文首行含唯一运行标记，内容覆盖中英文、标点与换行。

正式持续场景按方案逐档升压，满负载保持 30 分钟；诊断场景直接运行指定 VU 和短时长。单校场景需要足够的同校账号；正式过载混合最高需要 7950 个不同账号。每轮正式场景应从同一数据基线重新建立独立库并重签凭据；不要在生产或已有业务库中恢复 / 清理。恢复场景特意保留上一轮积压，不重置数据库。

### 输出和判定

每个 run_id 目录包含：

- `manifest.json` / `run-config.json`：模式、版本、提交及未提交文件、实际数据量、目标 VU 和阈值。
- `metrics.json.gz`：k6 逐样本数据；`k6-summary.json`：整体、接口、阶段与逐波阈值；`aggregate.json`：接口 / 阶段 / 分钟结果、实际出现的不同用户数及采样 VU。
- `observations.ndjson`：5 秒资源与数据库样本；`database-before.json` / `database-after.json`：库计数、数据库统计和独立诊断轮次的真实帖子列表 SQL 执行计划。
- `ledger.ndjson` / `verification.json`：写尝试账本、成功写入逐条核对、正文摘要与学校 / 作者归属、重复标记、超时后已提交但响应不成功的数量。正文、Token 和数据库连接串不写入账本。
- `console.log` / `k6.log`：运行日志；本地模式的 API / PG 日志另存于输出根目录，均需按敏感证据保护。

达到 k6 阈值不等于最终容量通过。需要同时确认：实际目标 VU 和时长、无压测端饱和、逐分钟表现、错误和全部写入账本、资源边界、权限负例、Outbox 一致性、稳定性及三次重复。工具不自动产生“8G4C 达标”的结论。非零退出码表示阈值或工具执行失败；诊断测试出现 429 属真实失败，不重试或剔除。

## 当前实现边界与后续专项

- 基础 fixture 已有不同正文长度、多校偏斜、审核 / 隐藏 / 删除 / 仅作者可见状态，但评论基线目前都是根评论，未自动生成关注 / 互动历史、回复链、来源绑定与来源故障替身；清单会明确记录这些限制，不能宣称完全还原方案的大数据集。
- 基线已发布帖子使用现有领域摘要 / 指纹逻辑准备测试审核记录与不可变发布快照，保持数据库发布证据约束；压测期间的新写入仍遵循默认手动审核策略，不绕过审核。没有来源订阅时核对库计数，不要求生成不存在的 Outbox；`verification.json` 会把来源原子性标为未验证。来源绑定、正常交付和故障恢复需在独立配置完成后补测，不依赖旧项目。
- 当前断言覆盖普通用户返回学校、资源类型 / ID、写入作者、正文及评论所属帖子；前置检查已覆盖非法 Token 和跨校读取。撤权、已过期会话、运行中权限变更仍需另行专项，不能从普通负载推断这些负例已通过。
- 不自动冷启动服务器、清操作系统缓存、采集远程代理连接数或真实磁盘 IOPS；由测试人员在独立环境按方案另行执行并附证据。
- 自测可显式运行 `node --test tools/performance/model.test.mjs` 和 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tools/performance -p '*test.py'`；覆盖安全参数、阶段对齐、结果解析、FD 证据及只读采集烟测，不发 HTTP 压力。
- 所有原始结果建议放 `/tmp` 或受控证据盘；`report/` 仅保留脱敏结果和瓶颈清单，不提交凭据、连接文件或真实用户正文。完成后由人员手动确认并清理独立资源。
## P01 准入 A/B（仅手动）

`local_probe.py --admission-mode bounded|immediate|legacy` 将明确模式传给本次临时 API，默认 `bounded`。`immediate` 与 `bounded` 的分类执行额度相同，区别是 Q=0、无额外等待；`legacy` 是历史普通共享 64 立即拒绝策略，不能当作只改变 Q 的对照。纯文本创建帖子仍走现有图片流程 100，不能用帖子单接口结果证明普通写队列已经验证。

显式启用原有 `LINJIAN_PERF_ENABLED=1`、目标确认、隔离夹具和 FD 预算后，对相同场景 / 数据 / 节奏分别运行两种模式，使用不同输出目录。不得修改 think time、阈值或自动重试来制造成功；闭环队列可能降低发起速率，必须同时比较尝试率、成功吞吐、拒绝率、超时和完整时延。未执行正式独立 8G4C 测试仍为 `NOT_VERIFIED`。

可选 `--admission-trace` 为临时 API 启用准入 debug 日志，记录模板路由 / 类别、到达、执行、拒绝原因、排队时间、handler / body 耗时及执行 / 驻留 / 等待占用；日志可能较大，需记录磁盘与日志 I/O 对对照的影响，两组观测配置保持一致。默认不启用详细日志。不记录原始 URI、正文、token 或学校 / 用户 UUID 标签。

运行 manifest 的 `server_admission_mode_declared` 仅是发压环境的声明，未设置时为 `unverified`。本地工具设置此声明；远端必须另行核对 API 启动日志 / 部署环境和二进制哈希，不能把压测进程环境当作服务端实际配置。已有性能阈值和显式运行门禁不变。

## 图片上传与带图发帖：100 用户基准

验收还要求每一波的真实上传未完成请求峰值达到 100（`image_upload_inflight_peak_by_phase`），不只检查配置的 VU 数或不同账号数。图片处理使用现成 TurboJPEG 与 fast_image_resize；x86/x64 构建须有 NASM（devbox 已固定版本），不接受无声回退到慢速标量编码。准备压测前停止本轮编译 / 功能回归，其他系统资源竞争必须单独记录，不能通过放宽阈值抵消。

`image-100` / `image-single-school` 复用本目录的 k6、安全目标校验、隔离数据库夹具、FD / 数据库观测和写入核对器。只有显式设置 `LINJIAN_PERF_ENABLED=1` 并执行工具才会发压，不进入默认测试、CI 或业务运行门禁。默认每轮 100 个不同的小程序账号，3 轮整点屏障同步上传；同一账号图片依次上传，不把 9 张图片误算成 900 个用户。每轮间隔 60 秒，超过间隔造成的调度漂移会使测试失败。

每个用户执行：真实二进制上传 → 同幂等键重传并校验同一素材 ID → 下载并核对实际长度和落库 SHA256 → 草稿租约 PUT → 带图发帖。客户端没有错误自动重试；同键重传是单独计数的幂等性验证。后端租约仅对 NOWAIT 素材冲突做有界整事务重试。SQL 核对压缩元数据、上传 / 成品摘要、学校 / 所有者、图片顺序、帖子正文与持久引用。上传失败但落库、发帖提交但响应失败、未能下载验证摘要均单列，不能按 HTTP 成功率掩盖。汇总分别记录业务流程并发和真正的图片上传并发，不能用多个 HTTP 子请求重复结束一个业务开始。

```sh
LINJIAN_PERF_ENABLED=1 LINJIAN_PERF_CONFIRM_TARGET=linjian_perf_local \
  devbox run -- python3 tools/performance/local_probe.py \
  --scenario image-100 --image-vus 100 --users 500 --posts 200 --comments 1000 \
  --image-sample small --image-count 1 --nofile 65536 \
  --k6 /path/to/k6 --output /tmp/linjian-image-performance
```

矩阵：多校 / 单校分别执行 `small`（512×512 随机 RGB PNG）、`medium`（1600×1200 随机 RGB JPEG）、`large`（1280×1280 随机 RGB PNG，接近 5 MiB）；另覆盖每帖 3 张 / 9 张，使用 `--image-count` 指定。同校至少准备 500 用户（夹具 5 校分配，每校至少 100）。样本由 Rust 已有 image crate 确定性生成，没有新增图片生成框架或一像素假负载。

基准阈值预先固定：上传成功率 ≥99.9%，上传 P95 ≤15 秒 / P99 ≤20 秒；整体带图发帖成功率 ≥99.9%，P95 ≤25 秒 / P99 ≤30 秒；幂等重传、租约、下载成功率各 ≥99.9%；每轮 100 账号全部参与，屏障最大漂移 ≤1 秒。业务请求超时不因压测上调，100 同步上传不等于 100 个解码线程。

本地工具仅做诊断，始终 `capacity_verdict=NOT_VERIFIED`；不能等同于独立 8G4C + 远程发压 + 真实 HTTPS 的正式容量验收。正式环境可使用 `run.py --scenario image-100 --mode acceptance --image-vus 100 ...` 并提供原有环境 / FD 证据；三波基准仍不能替代长时间稳定性和独立磁盘吞吐验收。不要使用真实账号、图片或生产库。

## P05：拒绝日志聚合诊断（手工执行）

资源拒绝默认启用固定类别计数与 WARN 窗口摘要，不需要新增配置；不依赖 Prometheus 导出器。普通请求拒绝不再逐条记录 debug，安全限流、未知业务 429 和真实 5xx 仍保留原有日志。每秒检查一次，单类别摘要间隔至少 10 秒，停机补报不受窗口限制；一次恢复摘要之后空闲不继续输出。不要把摘要条数当拒绝数，也不要将资源计数、准入计数与 HTTP 错误计数相加解释成独立请求数。

以下测试默认忽略，仅人工显式执行，不进入普通测试、CI、启动门禁或现有 VU 场景：

```sh
LINJIAN_PERF_ENABLED=1 devbox run -- cargo test \
  --manifest-path backend/Cargo.toml --lib \
  observability::rejections::diagnostic::rejection_logging_diagnostic \
  -- --ignored --exact --nocapture --test-threads=1
```

诊断输出 `P05_LOG_DIAGNOSTIC` JSON：每组 100000 次拒绝，预热 1 轮，交替顺序测量 5 轮，比较原逐条 debug 与聚合逻辑在 WARN / DEBUG 下的耗时、JSON 字节与事件数量。原模式包含相同指标调用及模拟计数，并非完整旧二进制回放；输出使用计数型内存 writer，不包含真实磁盘、采集器、HTTP、数据库或 worker 调度开销。默认是 debug profile，可在 `cargo test` 后添加 `--release` 另测，但必须分别保存构建条件，不能混为同一基线。

该微诊断不能证明 8G4C 容量、接口吞吐改善或日志是主要瓶颈；正式验收仍需独立环境等负载对照，核对成功吞吐、429、延迟、CPU、日志输出及窗口计数。慢 writer 的单在途输出、停机尾数、并发计数和安全错误日志由定向功能测试覆盖。当前没有全局替换日志 writer；只有真实输出阻塞对照支持时才考虑 `tracing-appender`。

## P06：独立资源、结构化夹具与证据闭环

P06 不会把诊断升级为容量认证。普通启动、Cargo/前端测试和 CI 都不会自动部署或发压；以下入口仅在人员显式执行时运行。业务配置、主池默认 10、数据库总连接预算均不因这些工具改变。

### 目标资源连续采样

先按 P07 在目标 Linux 主机启动 FD 采集器。然后使用同一服务器标识和预先选定的本轮 ID：

```sh
LINJIAN_PERF_ENABLED=1 python3 tools/performance/resource_probe.py \
  --run-id perf-20261208-r01 --server-identity perf-server-01 \
  --fd-observations /tmp/linjian-server-fd/observations.ndjson \
  --data-path /actual/postgresql/data \
  --output /tmp/linjian-server-resources.ndjson
```

`--data-path` 必须指向真实数据库持久盘挂载点，不能用根盘可用空间代替。默认 `--scope /` 适合专用 4 vCPU / 8 GiB 虚拟机；较大宿主机必须先将 API、代理、数据库及 worker 放在同一受控父 cgroup，再传 `--scope /实际父组`。工具不修改配额、不调用 swapoff/drop_caches、不移动进程；v1 cgroup、无法读取完整宿主 `/proc` 或服务证据的环境不支持正式验收。

采集器每 2 秒记录 CPU/内存有效上限及祖先约束、服务归属、根进程可执行文件 SHA256、主机/启动身份、swap、PSI、磁盘和网络原始计数；相同服务 cgroup 的细节去重，避免随数据库进程数重复膨胀。短命子进程正常退出单列，根进程退出/PID 复用不按正常退出忽略。文件 0600 且禁止覆盖；放在 0700 的受控目录，不能向公网暴露。

将 FD 和资源文件持续同步到独立发压机，保留完整 NDJSON，使用完整文件原子替换、保持序号；刷新不超过 5 秒。正式 `run.py` 必须显式传同一 `--run-id` 及 `--server-resource-observations`。每 5 秒联查 FD 与资源，拒绝错误身份/配额、同机发压、重放/倒序/缺口、swap、OOM 和资源漂移；目标磁盘可用小于 20% 中止。对齐采集时钟，样本最多允许陈旧 15 秒，首次/最后缺观测会在离线评估中失效。

发压端按自身真实 cgroup 采样，不再把宿主 CPU 空闲误当作受限组充足。CPU 或内存超过 80% 持续 30 秒标无效并中止；这只是生成器有效性红线，不是业务阈值。端口/FD 错误、调度、网络/带宽与宿主 steal 仍须结合原始观测人工复核。单机率不足时再评估 k6 分片，不降低 VU。

`--cache-state cold|warm|uncontrolled` 只声明该轮条件，默认 uncontrolled，绝不会因标签自动验证缓存状态。重启、冷数据快照、预热过程与命中率证据另附；数据库重启不代表页缓存已清空。

### 夹具 v2 与来源工具

重新构建 `performance_fixture` 后，现有 prepare 默认生成 v2：批量合法回复链（四层一组）、同校跨作者回复、关注、帖子互动、已读/未读通知和历史活动；清单记录实际结构、状态、文本字节及固定 seed。正文按 UTF-8 字节预算而非字符重复数生成。实际规模与结构在正式运行前从数据库重新检查，旧 roots-only 夹具不会自动升级为已验证。

数据是合成分布，不是生产匿名画像；注销隐私、个人隐藏、真实线程宽度/热点画像仍需独立准备与核对，不因 v2 存在就自动通过。来源默认仍未配置，不凭空制造推送通过证据。

正式规模结构扫描使用只读事务，局部 statement_timeout 为 300 秒，提交/回滚后不留在池连接，不改变 API 超时。prepare/inspect/鉴权前置会预热部分数据，普通 run 的 `cold` 声明不能证明真正冷态；必须另外保留受控冷态建立、启动顺序及首批请求专项证据。

来源准备命令（仅已确认的独立夹具库）：

```sh
backend/target/release/examples/performance_fixture bind-source \
  --fixture-id "$FIXTURE_ID" --school "$SCHOOL_ID" \
  --confirm-source-origin https://source.linjian.test --route fixture-route
backend/target/release/examples/performance_fixture source-snapshot \
  --fixture-id "$FIXTURE_ID" --post "$POST_ID" > /private/run/source-before.json
```

绑定复用现有来源 Service 的能力认证、路由检查、权限与修订号，不直接插入伪造绑定。要求显式 `LINJIAN_PERF_ENABLED=1`、原有确认测试库及后端来源环境配置，来源 HTTPS origin 还必须精确匹配显式确认且域名以 `.test` 结尾；仅限夹具学校。使用系统信任的测试 TLS 证书、正确 DNS 和现有后端配置，不关闭签名或 TLS 校验。来源凭据不得进入报告或小程序。

现成 WireMock 独立实例可复用 `source_mock.py` 生成映射、故障及脱敏 journal；实施前由部署人员锁定批准的 WireMock 版本/镜像 digest，在独立机器配置 HTTPS 前置代理或 HTTPS listener，并将 HTTP 管理端仅绑定 loopback：

```sh
LINJIAN_PERF_ENABLED=1 python3 tools/performance/source_mock.py mappings --output /private/mappings.json
LINJIAN_PERF_ENABLED=1 python3 tools/performance/source_mock.py inject \
  --mock-admin http://127.0.0.1:18080 --fault 500 \
  --fault-id 00000000-0000-0000-0000-000000000010 --output /private/fault-start.json
LINJIAN_PERF_ENABLED=1 python3 tools/performance/source_mock.py recover \
  --mock-admin http://127.0.0.1:18080 \
  --fault-id 00000000-0000-0000-0000-000000000010 --output /private/fault-end.json
LINJIAN_PERF_ENABLED=1 python3 tools/performance/source_mock.py journal \
  --mock-admin http://127.0.0.1:18080 --output /private/receiver.json
```

将 mappings 数组中的每个对象按 WireMock 官方导入方式装配；不把包含 `mappings` 的汇总文件直接当单条映射。还支持 `--fault timeout|disconnect`，分别延迟 15 秒和空响应；只匹配来源 events POST。恢复只删除指定 UUID，不清空全部规则/接收记录。不要在共享 mock 注入。journal 输出事件 ID、正文哈希、状态及时间，不输出签名请求头或正文；原始 journal 仍需私密保管。

**mock 不验证 HMAC，也没有独立持久化业务副作用；映射/故障 adapter 的单元测试不等于 WireMock 镜像已联调或 exactly-once 已验证。** 接收成功但响应丢失、worker 重启、接收侧幂等和真实网络故障仍需补真实观测，必要时适配现成 Toxiproxy，不自造网络代理。

对正文/事件前后快照可做离线必要条件检查：

```sh
python3 tools/performance/special.py --before /private/run/source-before.json \
  --after /private/run/source-after.json --case positive --output /private/run/source-check.json
```

支持 positive/negative/rollback/fault/recovery；零事件不能通过来源正例，恢复必须有真实待处理事件及成功 receipt。此结果仅为快照断言，仍标 REVIEW_REQUIRED；回滚快照相等不证明曾在事务中注入故障，需要实际回滚时序证据。Outbox 保留 accepted 行，不要求表清零。

撤权/停校/过期/刷新可先复用已有确定性回归（示例）：

```sh
LINJIAN_PERF_ENABLED=1 python3 tools/performance/special_regression.py \
  --case session_expired --output /private/session-regression
```

只接受已确认 `linjian_perf_*` 的 `LINJIAN_TEST_DATABASE_URL`；`--case` 清单见 help。固定 cargo `--exact`，明确拒绝“执行 0 项”或默认忽略造成假通过。该入口不是运行中负载专项；排队/执行中撤权时点、真实过期会话和冷热缓存的正式证据仍需在目标机按方案采集。

### 离线评估与人工复核

```sh
python3 tools/performance/assess.py --run /private/runs/perf-20261208-r01 \
  --output /private/run-assessment.json
python3 tools/performance/assess.py --suite /private/runs/suite.json \
  --output /private/suite-assessment.json
```

suite 示例：`{"schema_version":1,"runs":["perf-20261208-r01"],"special_evidence":"special.json"}`；special 示例：`{"schema_version":1,"cases":{"source_positive":{"artifacts":{"source-before.json":"实际SHA256","source-after.json":"实际SHA256","source-check.json":"实际SHA256"}}}}`。路径相对 suite 目录，禁止越界、重复轮次或混用代码/配置基线。原始性能包统一留在该私密根目录，分享报告时只附脱敏摘要。

评估重新从原始 k6 样本计算 aggregate，校验实际持续时间、每操作/分钟成功率和延迟、每完整平台分钟的独立用户、写入对账、结构与资源连续性，保存原始文件 SHA256；旧 schema、短时/同机诊断、缺失/篡改样本不会因填写 PASS 而通过。每分钟用户证据复用既有 user_seen 标签并按样本时间分桶，不新增分钟高基数标签；首尾不足完整分钟的用户数不作为满分钟证据，但错误和延迟仍保留。

单轮 PASS 仅表示已实现的必要检查通过，`capacity_verdict` 始终 NOT_VERIFIED；套件缺少三轮主场景、2 小时长稳、来源故障、会话、撤权或冷热专项时不能认证。专项证据哈希正确也只到 REVIEW_REQUIRED，不接受一个 PASS 布尔值代替事实。最终仍由人员复核部署/画像、接收幂等、故障时间线和全套证据后签署限定范围的报告；工具不伪造人工签署。

P06 定向功能检查（不发压）：`python3 -m unittest discover -s tools/performance -p '*test.py'`、`node --test tools/performance/model.test.mjs`；后端 fixture 的真实 SQL 回归是默认忽略的 example 测试，必须提供空的独立确认测试库并显式 `--ignored --exact`，不得对现有业务库运行。
