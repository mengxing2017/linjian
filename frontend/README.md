# Frontend 工作区

- `apps/web`：React + Ant Design 管理/运营与现有社区 Web，部署到 Caddy。
- `apps/miniapp`：uni-app + Vue 3 + TypeScript 微信小程序，产物上传微信平台。
- 根目录 `api-contract/`：唯一接口 DTO、JSON:API 协议与业务 client；不部署。

## 开发与验证

使用 Node.js 26 与 pnpm 11.22.0（可进入 `devbox shell`），从仓库根运行：

```bash
make install
make check-web
pnpm --dir frontend dev
pnpm --dir frontend dev:miniapp
```

`make check-web` 包含 contract 的浏览器及无 DOM 类型检查、契约测试、双客户端类型检查/lint/测试/生产构建与导入边界检查。单独校验小程序使用 `make check-miniapp`。

前端工作区的 `test` 按包依次运行小程序与 Web；包内仍使用各自的 Vitest worker 配置。避免两个测试池同时争抢 CPU、内存，使单端通过的交互测试在完整检查时误报超时。权限大表单中的控件优先按关联标签查询，并把查询限制到当前对话框；不通过延长超时、关闭可见性判断或自动重试掩盖失败。

Web 测试按文件类型分为 `unit` 与 `ui` 项目：`*.test.ts` 在 Node 中验证逻辑、契约装配与权限规则，不启动 JSDOM；`*.test.tsx` 使用 JSDOM 31，并通过测试专用 ConfigProvider 设置 `motion: false`，保留真实 Ant Design 组件与样式可见性检查。测试文件保持隔离，默认使用单个 worker，单项超时 5 秒，不自动重试；资源充足的独占环境可显式使用 `--maxWorkers=2`，不能仅凭少量定向测试的提速就提高完整检查的默认并发。工作区导航测试预加载页面模块，不把首次模块转换开销混入交互等待；数据 mock 在渲染前配置。测试优先覆盖权限、学校边界、关键读写和失败恢复，不为纯样式、第三方组件固定参数或 chunk 加载时机单独增加重型界面用例。命令行可单独运行并显示每项耗时：

```bash
devbox run -- pnpm --dir frontend/apps/web exec vitest run --reporter=verbose
devbox run -- pnpm --dir frontend/apps/web exec vitest run --project=unit
devbox run -- pnpm --dir frontend/apps/web exec vitest run --project=ui
```

Web 默认 `http://localhost:5173`，通过 Vite 代理请求 `LINJIAN_DEV_API_UPSTREAM`（默认 `http://127.0.0.1:8080`）。根 `frontend dev` 继续转发参数给 Web，例如 `pnpm --dir frontend dev --host 127.0.0.1 --port 5174`。

开发和构建通过 Vite 的精确入口别名读取仓库 `api-contract/` 源码，避免 pnpm `file:` 安装副本在接口更新后保留旧导出。修改契约源码可直接触发开发服务更新；新增 package exports 或修改 Vite 配置后重启开发服务。

## 微信小程序配置

小程序本地图标的压缩迁入、语义映射、来源说明与验证流程见 `apps/miniapp/ICONS.md`。仅使用通过无损压缩和逐文件体积校验的项目内资源，普通构建不访问原项目。

1. 将 `apps/miniapp/.env.example` 复制为同目录 `.env.local`，配置 `VITE_LINJIAN_API_BASE_URL` 为实际 API 的 HTTPS origin，不带路径，不带凭据。这里使用与 Web 相同的 Rust API，不接 PHP 或 uniCloud。
2. 在 `apps/miniapp/src/manifest.json` 的 `mp-weixin.appid` 中设置自己的小程序 AppID（写入构建产物）；本地调试的 appid 放在 `apps/miniapp/src/project.private.config.json`（构建时复制到 dist 产物）或 `apps/miniapp/project.private.config.json`（直接导入 `apps/miniapp` 时生效），两者均已被 `.gitignore` 忽略。`apps/miniapp/project.config.json` 允许提交，禁止写入 appid，`pnpm lint` 与 `make check-miniapp` 会校验。仓库不填示例真实身份，不包含 AppSecret。后端配置对应的 `LINJIAN_WX_APP_ID`、`LINJIAN_WX_SECRET`（准确配置名见根 env.example）。
3. 微信后台配置对应请求域名；图片通过 `uni.request` 认证读取原始字节后写入本地临时文件，私有图片不依赖浏览器 Cookie，不向第三方图片地址发送 Bearer。
4. 调试/预览：运行 `pnpm --dir frontend build:miniapp`，用微信开发者工具**直接导入 `apps/miniapp/dist/build/mp-weixin`**（自定义 tabBar 需要以产物目录作为小程序根）。`apps/miniapp/src/project.private.config.json` 中的本地 appid、域名校验设置会在构建时复制到产物，该文件已被 `.gitignore` 忽略。需要保存后自动重新编译时，运行 `pnpm --dir frontend dev:miniapp`，直接导入 `apps/miniapp/dist/dev/mp-weixin`。
5. 用真实身份及隔离学校验收登录、绑定、图片选择、发布、后台审核、详情互动和弱网恢复。构建成功不表示真实微信身份或真机验收完成。

发布与代码质量检查使用 `build:miniapp` 的 `dist/build/mp-weixin` 产物：构建会压缩全部 JS（包括 uni-app 直接复制的原生底栏），并从 manifest 生成开启压缩的微信配置。`dist/dev/mp-weixin` 用于调试，不作为上传或质量检查的发布包；重新构建后在微信开发者工具中重新编译再检查。项目入口和构建产物均关闭 `compileHotReLoad`：修改 Vue 模板会改变 uni-app 的渲染字段及组件属性索引，不能保留旧页面数据继续渲染。若出现 `159,5,1` 一类数字文字或帖子卡片消失，先关闭“启用代码自动热重载”，清除编译缓存并完整重启小程序；不要只热刷新页面。本地私有配置也不要覆盖为开启。构建会检查 Feed 的 JS/WXML 列表、卡片属性和按钮文字绑定。

默认开启小程序域名检查，关闭 uniStatistics。生产发布与微信审核单独进行，不加入 Compose；Web Dockerfile 安装/构建 contract + web，；使用帮助由 Web public/docs 静态文件随 Web dist 交付。

### 小程序登录门禁

业务页面统一通过 `apps/miniapp/src/app/page-lifecycle.ts` 的 `useProtectedScreen` 验证登录态，认证通过后才挂载业务内容。无凭据、退出或会话续期后仍确认失效时，通过 `app/auth-navigation.ts` 合并跳转并清空页面栈，返回 `/pages/user/login`。登录页不提供游客入口；断网、超时和服务端临时错误保留凭据，在页面内显示错误并允许重试，不误判为登出。

公开例外仅为登录页、受入驻 ticket 约束的 onboarding 页及 `/pages/user/policy` 协议页。`phonePrivacy` 与 `legal` 仍是受保护页面。新增业务页必须接入守卫与认证状态视图，`tests/page-auth-policy.test.ts` 对照 `pages.json` 验证全部页面的未登录拦截和网络失败重试。登录成功仅恢复经过校验的帖子详情或同账号发布目标，仍执行学校访问校验。

## 接口与边界

### 小程序图片调度与观测

私有图片共享并发 2 的下载预算，按交互、可见、背景排序，等待任务每 2 秒老化防止饥饿；默认 15 秒预算包含排队与网络阶段。图片请求按学校/登录 scope、source、变体去重，只有最后一个消费者离开才取消在途请求，解码失败会失效本地文件再重取。首次下载在后台清理前次进程留下的本功能 `.img` 文件，不删除草稿或其他用途文件。

首页帖子、运营与快捷服务独立加载，Banner/快捷图逐张显示；群码在需要自动弹出或手动点击时下载，服务渠道码在点击时下载。平台服务配置按显式 scope 合并并短期复用 15 秒，强制刷新绕过已完成缓存，过期点击重新校验配置；缓存响应补偿 `server_time`，不延长资源有效期。平台联系码以图片 `load/error` 判定实际显示状态。

点击帖子图片优先打开单张原图；“查看组图”是独立入口，可继续打开完整的原生多图预览，不预下载同帖其余原图阻塞单图操作。

`apps/miniapp/src/shared/performance.ts` 导出 `performanceSnapshot()` / `clearPerformanceSamples()`，最多保存 128 条匿名样本，供调试接入使用：`download_queue` 是排队，`download_network` 是实际请求，`download_total` 包含排队，另有 `image_write`、`file_cache`。缓存样本区分本地命中与在途共享；不记录 URL、用户、学校、图片、token 或请求正文。样本不是持久日志或线上测速结果，真机 `image load` 与帧率仍需用开发工具采集。

### 契约与权限

帖子详情互动使用只读 `GET /api/v1/schools/{school}/posts/{id}/interaction-state` 同步计数和本人状态，点赞、收藏、关注与评论刷新不重新请求带浏览计数的详情。社区读取的点赞数、评论数为必填字段，缺失按协议错误处理，不兼容旧响应。评论包含回复，公开计数仅包含已通过、可见、未删除记录，待审提交不直接加数。

小程序仅开放用户主动好友/群分享，使用中性标题和本地静态封面，不外发私有图片或帖子标题；分享不授予学校权限。默认封面生成源为 `apps/miniapp/tools/build-share-cover.mjs`，修改后运行 `node frontend/apps/miniapp/tools/build-share-cover.mjs`（仓库根目录）更新 PNG。朋友圈、码/海报和复制链接不在本期开放，真机验证与发布验收仍须独立完成。

只有 feature 的 `api/index.ts`、`api/client.ts`、`api/contract.ts` 引用 `@linjian/api-contract/*`，禁止绕过 package exports 深层导入。所有 `index.ts` / `index.tsx` 只保留导入、导出及类型声明，不创建客户端、定义组件或初始化状态；组件实现在具名 `*-page.tsx` 中，feature 客户端装配在 `api/client.ts` 中。

两端从各自 `app/api` 取得共享 client。小程序只在 `app/api/client.ts` 调用一次 `createClient(createUniTransport(...))`；它通过 identity 的纯 `api/contract.ts` 获取平台协议工厂，不依赖 identity API 实例或其入口。Web 的应用级 client 复用 contract 已有浏览器单例，确保 Cookie、CSRF、multipart 和会话过期监听共享同一状态，不额外创建 transport 或 client。identity API 保留原有 `client` 导出，但其他 feature 的客户端不得借此获取共享 client。入口的 re-export 仍可能加载单例装配模块，不承诺运行时导入完全无初始化。

Web 与小程序禁止互相引用，社区不得依赖管理工作区，shared 不定义 DTO/client。`tools/check-boundaries.mjs` 检查静态导入、类型导入、re-export、动态导入、Vue script、跨 feature 的 `api/client` 深层导入和运行时循环依赖；纯类型依赖不计入运行时循环。两端的类型检查与独立构建验证实际使用的公开入口，不再冻结入口拆分前的全量导出清单；china-regions 保留消费者行为测试与地区数据校验。

平台中立 client 通过 transport 传输，统一编码 JSON:API、验证资源/分页并保留服务器错误。Web 保留 Cookie + CSRF client；小程序使用独立 Bearer 和可信 HTTPS origin。写入不自动重试，响应丢失时先核对“我的发布”。

小程序学校缓存、页面请求代次、私有图片与草稿按账号/学校隔离；切校取消旧请求，撤权清理页面，退出清 token 与私有图片。草稿保留于本机，只能在相同账号与学校恢复，编辑器隐藏时自动保存非空草稿，发布成功删除对应草稿。敏感终端可在丢弃草稿后退出。

## 迁移范围

### 小程序根导航与发布

小程序使用“首页、动态、消息、我的”四个原生根 Tab；`apps/miniapp/src/custom-tab-bar/` 是原生微信自定义底栏，中间加号通过统一导航打开独立发布页，不占第五个根 Tab。`routes.json` 是根页映射来源，构建后会校验配置与原生组件产物；不需要原项目服务或 UI 框架。

应用通过 `app/tabbar.ts` 将当前路由、学校主题和未读状态桥接到原生组件。根页跳转使用 `app/navigation.ts`，正常切换不清空页面实例；动态页固定展示关注内容。详情、搜索、资料、选校及编辑器不显示根底栏。安全区和底部占位只加在根页容器。

发布编辑器的“取消”支持继续编辑、保存草稿退出和放弃修改退出；系统返回与后台隐藏采用本地自动保存，不承诺微信系统手势会弹退出确认。放弃或成功提交后不在 hide 中复活草稿；账号/学校变化不写入另一作用域。成功后替换编辑页进入详情并保留来源根页；直接进入编辑器时补建首页返回路径。登录续接仅接受固定帖子详情或发布意图，有效期 30 分钟，已知账号不跨账号续接。

消息角标读取 `GET /api/v1/schools/{school}/notification-summary`，按账号和学校共享权威未读总数；0 隐藏，超过 99 显示 `99+`。前台恢复及进入消息页按 30 秒新鲜度刷新，成功已读强制重查，旧请求不得覆盖已读后的结果。首次失败不显示虚构数量；旧 API 暂无该接口时不阻断导航或通知列表。消息页支持下拉刷新，普通切回保留列表与分页，汇总变化时重载列表。

真机视觉、安全区、页面栈和系统返回仍需使用微信开发者工具及 iOS/Android 实机验收，自动构建检查不代替这些结论。

保留 18 个旧注册路径，新增非 tabBar 的动态编辑页以支持带参数跳转，使用薄页面 + feature 组件组织；页面生命周期由注册页显式转发给 feature。功能包括发现/关注/收藏/搜索/我的发布、详情评论回复与举报、图片发布/编辑/删除、学校绑定/切换、昵称、通知已读、资源与反馈图片。

校园标签页展示首页菜单配置标签，不提供普通校园服务或学校说明页面，不冒充服务端精确标签筛选；旧粉丝及点赞人员明细明确下线，我的关注与互动消息保留。位置、视频、手机号/头像修改、短信登录不在首期恢复。旧整数详情链接不自动猜测 UUID，需使用已验证的迁移映射后再做兼容发布。

复用旧默认主题色、双列内容卡片/图片预览等交互及默认头像素材。未整包复制旧 UI 库和混合 PHP 调用的巨型页面；Vue 2 全局注入已由 Vue 3 feature 与显式 client 代替。

## 公开入口约定

`index.ts`、`index.tsx` 是公开入口：保留稳定的默认导出、命名导出和类型导出；页面入口只装配会话与具名组件。查询、状态、事件处理和业务表单放在具名模块，模块内部不反向依赖自身的入口。

- Web 社区入口接入会话，`community-content.tsx` 协调学校和页面数据，发布、评论、帖子操作、消息、个人信息及反馈各有独立组件。
- 身份入口导出 `session-gate.tsx`，登录表单在 `sign-in.tsx`；学校上下文的查询在 `queries.ts`。
- 后台各 feature 入口导出具名业务页面；工作区的业务拆分见其目录下的 README。
- `app/shell/index.tsx` 只导出布局、角色文案和导航；管理端页面入口使用默认导出。
- API 的 `index.ts` 是 contract 适配边界，保留 client 装配与类型导出。只有这些文件可以直接引用 `@linjian/api-contract`，其他业务模块通过所属 feature 的 API 入口访问。
- 小程序的 `pages/**/index.vue` 保留页面注册、主题和 `useScreen` 生命周期接线；业务实现位于 feature 组件。Web 启动页和文档的 `index.html` 保留静态页面入口职责。

`make check-web` 包含公开入口边界检查，防止状态、查询和业务函数重新进入 TypeScript 的 index 文件。小程序与 Web 仍独立构建，禁止互相引用。
