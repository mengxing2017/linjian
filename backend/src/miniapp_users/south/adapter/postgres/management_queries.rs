use super::*;

use super::profiles::{VIEW, decode};

impl Repository {
    pub async fn list(&self, a: &Actor, school: Option<Uuid>, q: &Query) -> Result<Vec<UserView>> {
        authorize(a, school, false)?;
        let (size, offset) = q.bounds()?;
        let order = q.order()?;
        if school.is_some() && (q.school_id.is_some() || q.unbound.is_some()) {
            return Err(Error::Invalid("学校范围不可覆盖".into()));
        }
        let scope = school.or(q.school_id);
        let sql = format!(
            "SELECT to_jsonb(v) FROM ({VIEW} WHERE ($1::uuid IS NULL OR a.bound_school_id=$1) AND (NOT $2 OR a.bound_school_id IS NULL) AND ($3::text IS NULL OR linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())=$3) AND ($4::text IS NULL OR u.nickname ILIKE '%'||$4||'%') AND ($5::text IS NULL OR u.mobile LIKE '%'||$5||'%') AND ($6::timestamptz IS NULL OR u.created_at>=$6) AND ($7::timestamptz IS NULL OR u.created_at<=$7) AND a.account_kind=coalesce($10,'ordinary') ORDER BY {order} LIMIT $8 OFFSET $9) v"
        );
        let rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .bind(scope)
            .bind(q.unbound.unwrap_or(false))
            .bind(&q.status)
            .bind(&q.search)
            .bind(&q.mobile)
            .bind(q.created_from)
            .bind(q.created_to)
            .bind(size + 1)
            .bind(offset)
            .bind(&q.account_kind)
            .fetch_all(&self.0)
            .await?;
        rows.into_iter().map(decode).collect()
    }
    pub async fn detail(&self, a: &Actor, school: Option<Uuid>, id: Uuid) -> Result<UserView> {
        authorize(a, school, false)?;
        let mut v = self.own(id).await?;
        if school.is_some() && v.school_id != school {
            return Err(Error::NotFound);
        }
        let records:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('created_at',created_at,'actor_id',actor_id,'action',action,'reason',detail->>'reason','from',detail->>'from','to',detail->>'to','operation',detail->>'operation','ban_id',detail->>'ban_id','previous_ban_expires_at',detail->>'previous_ban_expires_at','ban_expires_at',detail->>'ban_expires_at') FROM audit_events WHERE object_id=$1 AND action='miniapp_user.status' AND ($2 OR school_id=$3) ORDER BY created_at DESC,id DESC LIMIT 50").bind(id).bind(a.platform_admin).bind(school).fetch_all(&self.0).await?;
        v.history = Some(records);
        Ok(v)
    }
}

impl crate::miniapp_users::south::port::ManagementStore for Repository {
    async fn list(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        query: &Query,
    ) -> Result<Vec<UserView>> {
        Self::list(self, actor, school, query).await
    }
    async fn detail(&self, actor: &Actor, school: Option<Uuid>, account: Uuid) -> Result<UserView> {
        Self::detail(self, actor, school, account).await
    }
    async fn status(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        account: Uuid,
        input: StatusInput,
    ) -> Result<()> {
        Self::status(self, actor, school, account, input).await
    }
    async fn platform_mobile(
        &self,
        actor: &Actor,
        account: Uuid,
        input: MobileInput,
    ) -> Result<()> {
        self.mobile(actor, account, input, true).await?;
        Ok(())
    }
    async fn school(&self, actor: &Actor, account: Uuid, input: SchoolInput) -> Result<()> {
        Self::school(self, actor, account, input).await
    }
}
