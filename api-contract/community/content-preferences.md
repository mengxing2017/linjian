# 内容不喜欢与个人阅读投影

个人不喜欢是账号、学校与单条内容之间的偏好，和内容审核、删除、点赞、收藏相互独立。所有接口使用 JSON:API，保留现有认证、学校读取资格、浏览器 Origin 和 CSRF 校验。成功响应为 `private, no-store`。

## 偏好接口

基路径 `/api/v1/schools/{school}`，`school` 和目标 ID 均为 UUID。

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/posts/{id}/content-preference` | 读取本人帖子偏好 |
| PUT | `/posts/{id}/content-preference` | 幂等设置不喜欢 |
| DELETE | `/posts/{id}/content-preference` | 幂等取消，不要求目标仍公开 |
| GET/PUT/DELETE | `/comments/{id}/content-preference` | 相同操作，目标为单条评论 |
| GET | `/me/content-preferences?target_type=post&page[number]=1&page[size]=30` | 本人当前学校的偏好列表，target_type 为 post 或 comment |

PUT 请求为 `{"data":{"type":"content-preferences","attributes":{"disliked":true}}}`。目标由路径提供，操作者由会话提供；不能代他人设置，不支持 PUT false 或反转 toggle。自己的内容不能不喜欢。GET/PUT 返回 `content-preferences` 资源；DELETE 返回 `{"data":null}`。不喜欢与取消不产生内容 revision、作者通知或来源 Outbox。

偏好属性为 `school_id`、`target_type`、`target_id`、`disliked`，可附 `created_at`；管理列表还可附 `available` 表示目标的公共可读性，不返回正文、标题、封面、姓名或摘要。已有偏好在目标下架后仍可读取或删除；没有偏好且目标不可访问时，沿用 403/404，不能探测其他学校内容。

重复 PUT 不更新时间或产生新行；重复 DELETE 仍成功。超时后用 GET 核对最终状态，不能自动发送反向操作。列表在 SQL 分页前筛选账号和学校，按创建时间、ID 降序，采用既有 JSON:API `meta.page`。

## 阅读响应

公开内容原有的学校、身份、审核、删除和账号生命周期校验仍先执行。原本可读但被本人屏蔽的帖子详情、互动状态或评论定位返回 `personally-hidden-content` 资源，`id=target_id`，attributes **仅含**：

```json
{
  "school_id": "11111111-1111-4111-8111-111111111111",
  "target_type": "post",
  "target_id": "22222222-2222-4222-8222-222222222222",
  "state": "personally_hidden"
}
```

共享 client 验证隐藏资源的字段白名单、学校、目标类型与 ID，然后抛出 `ContentHiddenError`。现有成功读取类型保持不变；消费方通过 `isContentHidden` 显示占位和取消入口，不能把它当作网络错误或无权限。同时导出 `ContentRead<T>` 供需要显式联合状态的消费者使用。

帖子被屏蔽时，普通列表在 LIMIT/OFFSET 之前过滤，不展示其图片、评论或浏览计数；热榜保持公共评分和 rank，在最终 limit 前进行个人过滤。后台管理和来源读取继续遵守各自权限，不受个人偏好影响。

评论讨论根节点增加 `root_state: available | personally_hidden | unavailable`，老响应可省略。`available` 时 root 必须非空，另外两种状态 root 必须为空。根评论被屏蔽但仍有其他可见回复时保留讨论容器；其他已屏蔽回复从预览和分页中排除。`reply_count` 为当前用户可见的已审核回复数，公共帖子总评论数保持原口径。可选 `has_more_replies` 表示当前读者所有可读回复（含自己的待审回复）是否超过两条预览；即使公开回复数为零，也不能丢失剩余待审回复的展开入口。

直接回复上下文 `reply_context` 增加 `{state:"personally_hidden",id:parent_id}` 分支，该分支禁止携带姓名、头像或摘要。原不可用分支仍只有 `{state:"unavailable"}`。正常分支保持原有直接对象与最多 80 字摘要。评论新增可选 `author_avatar_url: string | null`，注销或缺失时使用默认头像。定位页码、预览、回复分页使用一致的个人过滤规则。

## 呈现规则

评论与回复显示“发言者 ▸ 直接回复对象”，所有回复只缩进一级。回复、不喜欢使用无边框操作；保留 44px 点击热区，删除和查看对话移入更多菜单或对象入口。不喜欢的内容提供即时撤销及“我的 → 不喜欢的内容”长期恢复入口。

双端按 `Asia/Shanghai` 格式化帖子发帖日期、评论和回复创建日期：当年 `MM-DD`，非当年 `YYYY-MM-DD`，月日补零，不显示相对时间或时分。无效日期显示“日期未知”。

机器契约见 [content-preferences.openapi.yaml](content-preferences.openapi.yaml)，示例见 fixtures 中 `content-preference`、`personally-hidden-post`、`comment-thread-personally-hidden`。
