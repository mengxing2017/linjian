# 小程序账号级消息

当前账号已屏蔽的帖子、评论及屏蔽帖子内的评论，不再出现在学校或账号级内容通知列表中，也不计入对应未读总数和分类数；其他账号不受影响。个人屏蔽不会写入新通知，不以系统消息引导用户回看内容。用户在原帖明确取消屏蔽后，仍可读且未读的既有通知才重新按正常权限参与查询。

个人中心用户名右侧的换校图标只负责申请与待审核操作。换校的最终处理结果直接显示在「消息 → 系统」，不提供独立结果页。申请人主动撤回不重复发通知。

## 消息阅读与处理

未读消息用标题前的圆点和加粗标题提示；已读后圆点消失，不再重复展示「已读」标签或禁用按钮。类别图标仅表示消息类型，不代表发起者头像。

卡片底部的「标记已读」只在未读时出现，提交成功后移除；失败时保留未读状态和操作入口。点赞、评论有可用目标时可通过「查看帖子 / 查看评论」打开，导航成功后标记已读；目标不可用时显示说明，仍可手动处理。关注、审核和换校结果不提供虚构的详情入口，换校结果正文完整保留。

当前已加载列表末尾的「全部标为已读」与全分类未读摘要同行，位于加载更多或末尾提示之前，不固定或悬浮。处理范围仍为账号可见的所有分类及所有分页，不是当前分类或已加载的几条消息。单条和批量操作均复用原有已读状态与摘要刷新，不根据页面显示自行清零未读数。

## 接口

所有接口使用有效的小程序 Bearer 会话；后台浏览器身份不允许使用。响应为 JSON:API，成功响应 `Cache-Control: private, no-store`。会话撤销仍需重新认证，现有入驻、登录、会话续期条件不变；学校不可用不妨碍**有效账号会话**查询账号结果。接口不会为已失效会话恢复权限。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/miniapp/notifications` | 本人账号消息及当前绑定学校内仍有权查看的学校消息 |
| GET | `/api/v1/miniapp/notification-summary` | 与列表相同可见性条件下的未读数量 |
| POST | `/api/v1/miniapp/notifications/{id}/read` | 幂等已读，保留首次 read_at；不可见或他人消息返回 404 |

列表支持 `page[number]`、`page[size]`，默认 1/30，size 范围 1～100，number 范围 1～100000；TypeScript client 按现有小程序约定默认每页 20。返回 `meta.page.number/size/has_more`，服务端多取一行判断 has_more，按 created_at DESC、id DESC 稳定排序。

不带筛选为全部；`kind` 支持 comment、like、follow、moderation、school_change_result；`category=system` 聚合 moderation 和 school_change_result。kind 与 category 互斥，未知分类、未知参数和重复参数拒绝。不能通过客户端指定学校或账号扩大范围。

返回通知资源 `type=notifications`。学校消息包含 `scope=school`、非空 school_id 和 null payload；账号结果包含 `scope=account`、null school_id、`kind=school_change_result`、申请 ID object_id、null 帖子/评论导航目标和类型化 payload。未知账号事件不默认公开。

payload 仅包含 version=1、request_id、status（approved/rejected/invalidated）、reason_code、to_school_id、to_school_name、closed_at。公开原因码为 verified_target_school/review_rejected/review_timeout/school_changed/account_closed/binding_or_account_changed，其余映射 application_processed；前端用公开文案解释，不传递后台自由文本。

摘要资源 `type=account-notification-summaries`，ID 为当前账号 ID，attributes 为 unread_count、comment、like、follow、system。system 已合计两类事件，不能再次累加 moderation。全部数含未知的既有学校通知类型，因此允许大于各已知分类之和。

错误沿用 JSON:API 错误结构：分页范围及分类错误 422，无法解码/未知/重复查询参数 400，未认证或过期 401，错误身份/权限 403，不可见消息 404；账号停用、封禁、注销沿用现有认证错误。机器可读契约见 `api-contract/community/account-notifications.openapi.yaml`，成功示例见 `api-contract/fixtures/account-notifications.json` 和 `account-notification-summary.json`。

## 标记全部已读

小程序消息页在当前已加载列表末尾提供「全部标为已读」，无需加载所有历史消息。已知全分类未读数为零时隐藏入口；数量加载中时禁用入口，数量读取失败时仅在当前列表仍有未读消息的情况下允许操作，不将未知数量当作零。当前分类为空但其他分类有未读时仍保留全局入口。确认框明确说明所有分类及未加载消息的处理范围，确认后调用 `POST /api/v1/miniapp/notifications/read-all`，不带请求体或查询参数；未知参数与非空请求体拒绝。成功沿用 JSON:API `{ "data": null }`，包含零条符合条件的情况，响应为 `private, no-store`。

范围为当前账号可见的全部分类、全部分页，包含当前有权访问学校的学校消息及账号级结果；无学校绑定时仍可处理自己的账号结果。账号和学校由服务端身份推导，不接受客户端扩大范围。消息不会删除，首次 `read_at` 不覆盖，已读变更不产生来源 Outbox。

后端在身份校验事务中使用一条批量 UPDATE，其语句快照之后才可见的通知保留未读。确认期间已到达、执行时已经可见的消息会参与处理；这不是点击时快照。重复请求使用新快照，可能处理新到消息，因此超时或断网后不自动重试，应先刷新确认结果。

写入后重新验证所有分类缓存及共享未读摘要，不在客户端直接清零角标。写入成功但读取失败时提示刷新状态失败，不误报写入失败。Web 学校作用域消息页不在此账号接口范围内。

## 事务、兼容与隐私

空库基线 `0003_community.sql` 直接定义通知作用域与唯一索引，学校通知默认值不变。统一终态函数在同一事务调用通知公开本地写入契约，覆盖人工审核、超时、学校绑定变动和账号清理产生的申请失效。任一写入失败则整个终态事务回滚；结果按账号、事件类型、申请 ID 去重。账号结果不进入来源 Outbox。

旧学校通知 API 不增加 scope/payload 字段，保持原 JSON 响应；客户端使用新账号 API 后统一服务端分页，禁止前端合并两个列表。

存量仅回填仍在个人数据保留期、未清理且账号仍有效的终态非敏感事实，created_at 和 read_at 都使用 closed_at，不制造未读红点。已清理数据不恢复。结果不含学号、材料、申请理由、审核人员或后台原因自由文本；材料清理后只保留非敏感事件摘要，账号注销时沿用 notifications 清理规则删除。

更换学校撤销原学校权限和会话；重新认证后仍能读取账号结果。学校消息继续严格检查当前绑定、有效成员关系、学校状态及内容可见性。历史目标学校仅是事件快照，不能据此改变当前学校和权限。
