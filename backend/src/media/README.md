# 媒体存储

状态：已实现并在 bootstrap/http 装配。运行和验收见 根 README.md 与 docs/runbooks/migration.md。

职责：受控图片上传、文件检查、访问与存储生命周期。

帖子列表派生图在授权后按 `feed-v1 + store_id + asset_id + size + sha256` 命中进程内缓存；暖命中不读取完整原图、不申请解码许可。冷生成按 key 合并，缓存锁仅用于查找/插入，不覆盖解码；不同素材使用现有解码 semaphore 有界并行。缓存保持 64 项/4 MiB 淘汰预算，重启后按需生成，不新增持久派生文件或迁移。缓存不能代替授权，返回前再次检查帖子/附件可见性；原图读取仍保留大小及 SHA-256 校验。调试日志提供命中、总耗时与成品字节数。

约束：文件大小、类型与学校访问范围由服务端校验；上传使用 `POST /api/v1/schools/{school}/media?purpose=post_image&key={uuid}`，请求为原始二进制，响应为 JSON:API。帖子只提交 `image_asset_ids`，按序写入 `post_images`，不持久化展示 URL。

帖子及反馈图片请求体不超过 5 MiB（5,242,880 字节）。后端分别按 `post_jpeg_v1`、`feedback_jpeg_v1` 规范化为不超过 1 MiB（1,048,576 字节）的静态 JPEG，校正方向、白底合成透明区域、动图取首个展示帧且检查所有帧；最长边从 2048 开始，有限次数降质/缩放，不能达标则拒绝。仅保存成品，不永久保存源图；其他用途保留原策略。反馈继续使用 `feedback_evidence` 用途及本校媒体 URL，不要求手机号验证。

`file_assets.upload_sha256` 是必填的请求二进制指纹，幂等比较不能使用压缩后的哈希，也不回退到 `sha256`。`sha256`、`size_bytes`、MIME、宽高和 `media_assets` 均描述成品。帖子资产和有处理版本的反馈资产必须为对应版本的 JPEG 且不超过 1 MiB，数据库约束同时覆盖 uploading 与 ready。ready 重试复用已完成资产；uploading 按当前处理版本恢复并核对成品哈希，不覆盖不同哈希对应文件。历史无处理版本的 ready 反馈附件继续读取、绑定和幂等返回，不自动覆盖原文件；旧 uploading 反馈返回重新选择提示，按既有 TTL/GC 清理，不混用新处理结果。

小程序在本地逐张预压缩，读取前后检查 5 MiB 上限。正常目标为 1 MiB；平台压缩不可用且文件不超过 5 MiB 时交给后端兜底。本地源图预算为 20 MiB、单边 8192、2400 万像素，不同时把 9 张大图读入 JS。重试复用同一临时成品与 key，临时文件丢失则生成新 key，移除、离开页面或切换学校时清理本功能生成的文件。

依次执行全部待执行迁移（包含 `0026_feedback_image_compression.sql`），再部署应用；后端对所有调用方的新帖子及反馈图片强制压缩。CPU 任务使用现有解码并发预算，饱和返回可重试 429。日志仅记录用途、处理字节数与耗时，不记录图像或 EXIF。观察压缩耗时、429、内存与存储增长；回退不得恢复原图落盘，可暂停图片上传并保持读取与文字提交。不提供历史文件回填或批量治理路径。

模块边界：

- domain/：领域对象、约束与状态转换，不依赖 Axum/SQLx。
- north/local/：用例编排与事务边界。
- north/remote/：路由、DTO 与身份提取，不写 SQL。
- south/port/：仓储与外部能力接口。
- south/adapter/postgres/：SQL 与行转换。

业务与权限回归位于 backend/tests/forum_database.rs 与 forum_boundary.rs，共享 client 位于 api-contract/src/modules/business。
