# 小程序 API 性能测试（仅手动执行）

目标和指标见 `report/8G4C服务器性能测试方案.md`：5000 个小程序用户读、300 个小程序用户纯文本写，不测试图片或 Web 管理后台并发。此目录不接入 Makefile、CI、Cargo 普通测试或前端测试入口。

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
  --target-file /tmp/linjian-perf-fixture/target.json \
  --credentials-file /tmp/linjian-perf-fixture/credentials.json \
  --environment-evidence /tmp/linjian-perf-environment.json \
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
  "server_identity": "填写实际独立服务器标识",
  "configuration_evidence": "填写配置快照与资源观测文件位置"
}
```

这份声明不等于自动验证硬件、网络或目标 API 的数据库配置；必须附实际证据人工核对。正式运行还要求服务器与压测进程的 FD 软上限至少为 `2 × 场景最大 VU + 1024`，不足时拒绝发压，不自动调高。远程服务器的主机 / 容器 / 代理指标由服务器端另外采集，脚本自身 `/proc` 数据只属于运行脚本的机器，不能冒充远端观测。`--server-pid` 也仅能监控本机进程。

### 场景

| 场景 | 负载 |
| --- | --- |
| `read-5000` | 摘要 50%、详情 30%、评论线程 15%、互动状态 5% |
| `write-300` | 纯文本新帖 70%、评论 30% |
| `write-posts-300` / `write-comments-300` | 全部发帖 / 全部评论 |
| `mixed-5300` | 5000 读 + 300 写，账号独立，正式平台期对齐 |
| `read-burst` / `write-burst` | 5000 读 / 300 写，统一屏障后连续三波，每波独立指标；发出偏差超过 1 秒不满足同步突发要求 |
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
- 自测可显式运行 `node --test tools/performance/model.test.mjs` 和 `python3 tools/performance/self_test.py`；前者复用现有 API contract fixture，后者验证安全参数、平台期对齐、突发阈值与结果解析，均不发 HTTP 压力。
- 所有原始结果建议放 `/tmp` 或受控证据盘；`report/` 仅保留脱敏结果和瓶颈清单，不提交凭据、连接文件或真实用户正文。完成后由人员手动确认并清理独立资源。
