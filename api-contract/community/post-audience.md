# 帖子作者范围

`audience=public | author_only` 与审核、治理状态正交。public 仍限于现有学校身份边界；author_only 仅作者及有权后台治理会话可读。小程序管理员身份无治理例外。普通 feed/search/hot/收藏/关注不包含 author_only，mine=true 包含本人非删除帖子。图片、评论线程、通知、来源附件遵循父帖权限。私密期间所有新增互动及分享关闭（包括作者），保留历史关系与可读历史评论。

创建可选 audience，缺省 public；完整内容编辑省略 audience 保留原值。仅作者能修改范围，管理编辑不能修改他人范围。范围改变与正文修改在同一事务完成；正文变化继续重新审核。

`PATCH /api/v1/schools/{school}/posts/{id}/audience` 使用 JSON:API：type=post-audience-settings，id 必须与路径相同，attributes={audience,revision}。返回 posts 资源及最新 revision。先校验身份、学校、非删除状态及作者，再校验 revision。401 身份失效，403 非作者或权限不足，404 不可读/删除，409 版本冲突，422 输入非法；沿用 Origin/CSRF。

单独切换锁定学校再锁帖子；revision+1、updated_at 更新，记录 post.audience.change，不改变 content_revision、审核、置顶、发布时间。版本相同且范围相同为无副作用成功；过期版本始终冲突。收紧不要求手机号及正常发帖状态，但仍须有效身份、可用学校及成员资格；失效/注销/已被撤销登录的身份不能操作。扩大范围经过正常写入资格与手机号检查。

纯范围切换（含恢复公开）不产生来源 upsert；收紧使来源不可用，取消可取消事件并使准备失效。恢复仍受原审核及治理限制。已保存/转发的内容无法自动撤回，网络在途请求也无法保证撤回。客户端失败后先读回，不自动重试扩大范围；404 清除正文、图片、评论及分享状态。旧响应缺 audience 可兼容为 public，未知枚举必须拒绝。

部署必须将 0014 迁移及所有读取/worker 后端作为同一发布单元，再开放客户端。禁止回滚到忽略 audience 的后端，不得批量公开私密数据用于回滚。研发验收不作为业务运行门禁。
