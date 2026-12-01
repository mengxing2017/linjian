use super::Repository;
use crate::{
    business::{Actor, Error, Page, Result, require, text},
    community::domain::case::{CaseManagementView, ReportInput, ResolveCaseInput},
};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

const JOINS: &str = " FROM cases c JOIN schools s ON s.id=c.school_id LEFT JOIN posts p ON p.school_id=c.school_id AND p.id=c.post_id LEFT JOIN accounts a ON a.id=c.account_id LEFT JOIN miniapp_users u ON u.account_id=c.account_id ";
const TITLE: &str = "CASE WHEN c.kind='feedback' THEN '意见反馈' ELSE '举报' END";
const REPORTER: &str =
    "coalesce(nullif(btrim(u.nickname),''),nullif(btrim(a.display_name),''),'未知用户')";
fn projection() -> String {
    format!(
        "to_jsonb(c)||jsonb_build_object('title',{TITLE},'reporter_name',{REPORTER},'school_name',s.name,'_post',CASE WHEN p.visibility<>'deleted' AND (forum_has_permission($3,$1,'content.post.read') OR (p.audit_status='approved' AND p.visibility='visible')) THEN jsonb_build_object('title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id)) ELSE NULL END)"
    )
}
async fn management(
    connection: &mut PgConnection,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
) -> Result<CaseManagementView> {
    let value: Value = sqlx::query_scalar(&format!(
        "SELECT {}{JOINS} WHERE c.deleted_at IS NULL AND c.school_id=$1 AND c.id=$2",
        projection()
    ))
    .bind(school)
    .bind(id)
    .bind(actor.id)
    .fetch_one(connection)
    .await?;
    serde_json::from_value(crate::community::domain::post_text::project_reference(
        value,
    ))
    .map_err(|_| Error::Unavailable)
}
impl Repository {
    pub async fn cases(&self, a: &Actor, school: Uuid, page: Page) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let managing = a.has_permission(school, "content.case.read");
        if managing {
            let allowed: bool =
                sqlx::query_scalar("SELECT forum_has_permission($1,$2,'content.case.read')")
                    .bind(a.id)
                    .bind(school)
                    .fetch_one(&self.0)
                    .await?;
            if !allowed {
                return Err(Error::Forbidden);
            }
        }
        require(
            page.status
                .as_deref()
                .is_none_or(|v| matches!(v, "" | "open" | "resolved" | "dismissed")),
            "处理状态无效",
        )?;
        let search = text(page.search.as_deref().unwrap_or(""), 0, 200)?;
        let (limit, offset) = page.fetch_bounds()?;
        let selection = if managing {
            projection()
        } else {
            "to_jsonb(c)-'handled_at'-'handled_by'-'submitted_ip'-'deleted_by'-'submission_key'"
                .into()
        };
        let rows: Vec<Value> = sqlx::query_scalar(&format!("SELECT {selection}{JOINS} WHERE c.deleted_at IS NULL AND ($8::text IS NULL OR c.kind=$8) AND c.school_id=$1 AND ($2 OR c.account_id=$3) AND ($4::text IS NULL OR $4='' OR c.state=$4) AND (c.content ILIKE '%'||$5||'%' OR ($2 AND ({TITLE} ILIKE '%'||$5||'%' OR (p.visibility<>'deleted' AND (forum_has_permission($3,$1,'content.post.read') OR (p.audit_status='approved' AND p.visibility='visible')) AND (p.title ILIKE '%'||$5||'%' OR p.content ILIKE '%'||$5||'%')) OR {REPORTER} ILIKE '%'||$5||'%'))) ORDER BY c.created_at DESC,c.id DESC LIMIT $6 OFFSET $7"))
            .bind(school).bind(managing).bind(a.id).bind(page.status).bind(search).bind(limit).bind(offset).bind(page.kind).fetch_all(&self.0).await?;
        if managing {
            rows.into_iter()
                .map(|row| {
                    let view: CaseManagementView = serde_json::from_value(
                        crate::community::domain::post_text::project_reference(row),
                    )
                    .map_err(|_| Error::Unavailable)?;
                    serde_json::to_value(view).map_err(|_| Error::Unavailable)
                })
                .collect()
        } else {
            Ok(rows)
        }
    }
    pub async fn resolve(
        &self,
        a: &Actor,
        school: Uuid,
        id: Uuid,
        mut input: ResolveCaseInput,
    ) -> Result<CaseManagementView> {
        a.permission(school, "content.case.resolve")?;
        input.validate()?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            school,
            "content.case.resolve",
        )
        .await?;
        // Lock live authorization rows to serialize handling with account/role revocation.
        let account =
            sqlx::query("SELECT active,platform_admin FROM accounts WHERE id=$1 FOR SHARE")
                .bind(a.id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(Error::Forbidden)?;
        let role: Option<String> = sqlx::query_scalar(
            "SELECT role FROM school_memberships WHERE account_id=$1 AND school_id=$2 FOR SHARE",
        )
        .bind(a.id)
        .bind(school)
        .fetch_optional(&mut *tx)
        .await?;
        if !account.get::<bool, _>("active")
            || !(account.get::<bool, _>("platform_admin")
                || role.is_some_and(|r| matches!(r.as_str(), "operator" | "admin")))
        {
            return Err(Error::Forbidden);
        }
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, school).await?;
        let previous: Value = sqlx::query_scalar(
            "SELECT to_jsonb(c) FROM cases c WHERE school_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE",
        )
        .bind(school)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::Conflict)?;
        if previous["revision"].as_i64() != Some(input.revision) {
            return Err(Error::Conflict);
        }
        if previous["state"] != input.state.as_str() || previous["resolution"] != input.resolution {
            sqlx::query("UPDATE cases SET state=$3,resolution=$4,handled_at=clock_timestamp(),updated_at=clock_timestamp(),handled_by=$5,revision=revision+1 WHERE school_id=$1 AND id=$2")
                .bind(school).bind(id).bind(input.state.as_str()).bind(&input.resolution).bind(a.id).execute(&mut *tx).await?;
            let current = management(&mut tx, a, school, id).await?;
            crate::audit::south::adapter::postgres::record(&mut tx,a,school,"case.resolve",id,json!({"previous_state":previous["state"],"state":current.record.state,"previous_revision":previous["revision"],"revision":current.record.revision,"previous_handled_at":previous["handled_at"],"handled_at":current.handled_at})).await?;
        }
        let current = management(&mut tx, a, school, id).await?;
        tx.commit().await?;
        Ok(current)
    }
}

impl Repository {
    pub async fn case(&self, a: &Actor, s: Uuid, v: ReportInput) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let post = v.post_id;
        sqlx::query("SELECT id FROM posts WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND (author_id=$3 OR $4 OR (audit_status='approved' AND visibility='visible'))")
            .bind(s).bind(post).bind(a.id).bind(a.has_permission(s,"content.post.read")).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let item=sqlx::query_scalar("INSERT INTO cases(id,school_id,account_id,kind,post_id,content,contact,images) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING to_jsonb(cases)-'handled_at'-'handled_by'-'submitted_ip'-'deleted_by'-'submission_key'").bind(Uuid::now_v7()).bind(s).bind(a.id).bind("report").bind(post).bind(&v.content).bind(&v.contact).bind(json!(v.images)).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        Ok(item)
    }
}

impl crate::community::south::port::CaseStore for Repository {
    async fn cases(&self, a: &Actor, s: Uuid, page: Page) -> Result<Vec<Value>> {
        Repository::cases(self, a, s, page).await
    }
    async fn case(&self, a: &Actor, s: Uuid, v: ReportInput) -> Result<Value> {
        Repository::case(self, a, s, v).await
    }
    async fn resolve(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: ResolveCaseInput,
    ) -> Result<CaseManagementView> {
        Repository::resolve(self, a, s, id, v).await
    }
}
