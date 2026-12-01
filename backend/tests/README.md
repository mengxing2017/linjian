# 后端测试组织

- `mod.rs` 只声明子模块和必要的显式 re-export，不放测试函数、夹具类型、trait 实现或 SQL。
- 场景与其专用辅助函数放在具名文件，例如 `post_deletion/author_deletion.rs`、`media_gc/lifecycle.rs`；不为测试代码另造生产业务分层。
- 跨场景夹具通过入口显式导出：`member_permissions_fixture::SchoolFixtures`、`phone_bindings_tests::verify_fixture_phone`。其他实现保持模块私有。
- 场景文件显式导入依赖；不通过入口的通配导入间接共享实现。
- 数据库场景仍由 `forum_database.rs` 注册，只接受 `LINJIAN_TEST_DATABASE_URL`。默认测试跳过需要隔离数据库的用例，不代表数据库验收通过。
- 模块调整须核对测试发现清单及子进程的 `--exact` 路径，避免过滤器不匹配导致零用例执行。

验证：`devbox run -- make check-backend`；提供隔离测试库后运行 `make test-integration`。也可使用现有 `test_database` example 创建临时 PostgreSQL 并通过 `LINJIAN_TEST_DATABASE_URL` 调用集成测试，不使用生产连接。
