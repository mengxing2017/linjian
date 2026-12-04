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

公开内容原有的学校、身份、审核、删除和账号生命周期校验仍先执行。原本可读但被本人屏蔽的帖子详情、互动状态或所属帖子被屏蔽的评论定位返回 `personally-hidden-content` 资源，`id=target_id`，attributes **仅含**：

```json
{
  "school_id": "11111111-1111-4111-8111-111111111111",
  "target_type": "post",
  "target_id": "22222222-2222-4222-8222-222222222222",
  "state": "personally_hidden"
}
```

共享 client 验证详情隐藏资源的字段白名单、学校、目标类型与 ID，然后抛出 `ContentHiddenError`。消费方通过 `isContentHidden` 显示最小占位和返回列表入口，不在帖子详情提供恢复操作，不能把它当作网络错误或无权限。

帖子被屏蔽时，普通列表、搜索、收藏、关注、作者动态与赞同列表保留其自然排序和分页位置，返回 `personally-hidden-posts`，不传输正文与互动投影。属性白名单为 `school_id/state/target_type/target_id/author_id/author_name/author_avatar_url/author_avatar_version`（后两项可省略或为 null），资源 `id=target_id`。禁止标题、摘要、图片、表情片段、标签、计数等字段。client 返回 `PostListItem` / `PostSummaryItem` 联合类型，以 `isPersonallyHidden` 区分，不伪造正常帖子字段。头像仍可按内容原有学校和作者权限访问，帖子图片、评论和详情继续不可读。

首页自动轮播的热榜属于主动推荐，不是自然浏览列表，继续排除已屏蔽帖子；不提升其排名或主动召回。后台管理和来源读取继续遵守各自权限，不受个人偏好影响。

评论讨论根节点有 `root_state: available | personally_hidden | unavailable`，老正常响应可省略。`available` 时 root 为正常评论，`personally_hidden` 时 root 为带作者的安全折叠项，只有 `unavailable` 时 root 为 null。评论根节点、回复预览、回复分页、定位窗口及作者评论列表都保留被屏蔽评论的位置与作者；独立资源类型为 `personally-hidden-comments`，嵌套对象使用相同字段白名单。在帖子折叠字段基础上，评论的 `target_type=comment` 并且必须有 `post_id/parent_id/root_id`，不得含正文、引用或计数。`CommentListItem` 与 `UserProfileComment` 为对应联合类型。`reply_count` 包含已折叠但原本可读的已审核回复，公共帖子总评论数不变。可选 `has_more_replies` 仍覆盖自己的待审回复；定位与分页使用同一谓词。

直接回复上下文 `reply_context` 的 `{state:"personally_hidden",id:parent_id}` 分支禁止携带姓名、头像或摘要。这是引用指针，不是列表折叠卡。原不可用分支仍只有 `{state:"unavailable"}`。正常分支保持原有直接对象与最多 80 字摘要。评论新增可选 `author_avatar_url: string | null`，注销或缺失时使用默认头像。

## 呈现规则

帖子菜单为“不感兴趣（屏蔽这条帖子，仅对你生效）”，评论更多菜单为“屏蔽这条评论（仅对你生效）”。成功后原位显示“该帖子/评论已被你屏蔽”和“取消屏蔽”，保留头像昵称，但不挂整卡详情点击，也不显示正文和互动栏。取消时先提交 DELETE，再重新读取最新可读内容；不得恢复旧缓存正文。请求结果未知时先保守折叠并提供原位重试，避免旧响应覆盖个人决定。取消后的重新读取失败也保持折叠，直到核对完成。

评论与回复仍只缩进一级。保留 44px 点击热区，不新增内容偏好页面、隐藏历史、通知、成功 Toast、“已不喜欢 / 撤销”提示条或定时恢复入口。

双端按 `Asia/Shanghai` 格式化帖子发帖日期、评论和回复创建日期：当年 `MM-DD`，非当年 `YYYY-MM-DD`，月日补零，不显示相对时间或时分。无效日期显示“日期未知”。

机器契约见 [content-preferences.openapi.yaml](content-preferences.openapi.yaml)，示例见 fixtures 中 `content-preference`、`personally-hidden-post`（详情最小响应）、`personally-hidden-post-list`（带作者的折叠列表）、`comment-thread-personally-hidden`。
