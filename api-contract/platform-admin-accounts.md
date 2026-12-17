# 平台管理员账号

拥有有效浏览器会话的平台管理员可以通过 `POST /api/v1/platform-admins` 增加平台管理员。请求和响应使用 JSON:API `accounts` 资源，响应只包含公开账号属性。`DELETE /api/v1/platform-admins/{id}` 无请求正文，成功返回 `{ "data": null }`。写入请求使用已登录的 Origin 与会话 CSRF 令牌。

`GET /api/v1/accounts` 的平台管理员行附带 `can_delete` 和 `delete_disabled_reason`，供页面说明当前的删除资格。执行删除时，服务端重新检查操作者和目标账号。删除本人返回 `403 cannot_delete_self`。当有效平台管理员少于两位时，删除其他管理员返回 `409 last_platform_admin`。有效管理员须拥有平台权限、处于启用和有效状态，并具备密码凭据。

删除会撤销权限、登录凭据与会话。历史业务和审计继续引用原账号 ID，用户名保留占用。重复删除返回 `404 not_found`。新增同名账号返回 `409 account_username_conflict`。

`PUT /api/v1/platform-admins/{id}/status` 接收 `accounts` 资源的布尔属性 `active`，成功返回 `{ "data": null }`。本人切换状态返回 `403 cannot_change_own_account_status`，导致有效管理员不足的停用请求返回 `409 last_platform_admin`。停用会撤销已有会话。启用后可使用原凭据重新登录。本人可通过个人中心调用 `PUT /api/v1/profile` 更新昵称。
