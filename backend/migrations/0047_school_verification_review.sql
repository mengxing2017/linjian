DO $$
DECLARE definitions jsonb;
BEGIN
    definitions := forum_permission_catalog() || '[
      {"id":"P69","key":"identity.verification.student.review","name":"审核本校学生认证","description":"查看待审学生证明和学号，通过或驳回本校学生认证","group":"学校与成员","applicable_roles":["admin"],"default_by_role":{"admin":true,"operator":false},"requires":[],"high_risk":true},
      {"id":"P70","key":"identity.verification.merchant.review","name":"审核本校商家认证","description":"查看待审商家证件和填报信息，通过或驳回本校商家认证","group":"学校与成员","applicable_roles":["admin"],"default_by_role":{"admin":false,"operator":false},"requires":[],"high_risk":true}
    ]'::jsonb;
    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', definitions));
END $$;
