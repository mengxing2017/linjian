use super::Repository;
use crate::{
    business::{Actor, Error, Page, Result, require, text},
    community::domain::case::{
        CaseCommentAction, CaseManagementView, CommentReportInput, ReportInput, ResolveCaseInput,
    },
};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

const JOINS: &str = " FROM cases c JOIN schools s ON s.id=c.school_id LEFT JOIN posts p ON p.school_id=c.school_id AND p.id=c.post_id LEFT JOIN accounts a ON a.id=c.account_id LEFT JOIN miniapp_users u ON u.account_id=c.account_id ";
const TITLE: &str = "CASE WHEN c.kind='feedback' THEN '意见反馈' ELSE '举报' END";
const TARGET: &str = "CASE WHEN c.kind='feedback' THEN 'feedback' WHEN c.comment_id IS NOT NULL THEN 'comment' ELSE 'post' END";
const REPORTER: &str =
    "coalesce(nullif(btrim(u.nickname),''),nullif(btrim(a.display_name),''),'未知用户')";
fn projection() -> String {
    format!(
        "(to_jsonb(c)-'comment_evidence')||jsonb_build_object('title',{TITLE},'target_type',{TARGET},'reporter_name',{REPORTER},'school_name',s.name,'_post',CASE WHEN p.visibility<>'deleted' AND (forum_has_permission($3,$1,'content.post.read') OR (linjian_post_public(p))) THEN jsonb_build_object('title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id)) ELSE NULL END)"
    )
}
async fn management(
    connection: &mut PgConnection,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
    detail: bool,
) -> Result<CaseManagementView> {
    let fields = if detail {
        "||CASE WHEN forum_has_permission($3,$1,'content.comment.read') THEN jsonb_build_object(
            'comment_evidence',c.comment_evidence,'comment_current',(
                SELECT jsonb_build_object('id',item.id,'root_id',item.root_id,'visibility',item.visibility,
                    'audit_status',item.audit_status,'deleted',item.deleted,'revision',item.revision)
                FROM comments item WHERE item.school_id=c.school_id AND item.post_id=c.post_id AND item.id=c.comment_id
            )) ELSE '{}'::jsonb END"
    } else {
        ""
    };
    let value: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {}{fields}{JOINS} WHERE c.deleted_at IS NULL AND c.school_id=$1 AND c.id=$2 AND (NOT $4 OR forum_has_permission($3,$1,'content.case.read'))",
        projection()
    )))
    .bind(school)
    .bind(id)
    .bind(actor.id)
    .bind(detail)
    .fetch_optional(connection)
    .await?.ok_or(Error::NotFound)?;
    serde_json::from_value(crate::community::domain::post_text::project_reference(
        value,
    ))
    .map_err(|_| Error::Unavailable)
}
impl Repository {
    pub async fn case_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<CaseManagementView> {
        actor.permission(school, "content.case.read")?;
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        management(&mut *self.0.acquire().await?, actor, school, id, true).await
    }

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
        require(
            page.target_type
                .as_deref()
                .is_none_or(|kind| matches!(kind, "post" | "comment" | "feedback")),
            "举报目标类型无效",
        )?;
        require(
            !matches!((page.created_from, page.created_to), (Some(from), Some(to)) if from > to),
            "举报时间区间无效",
        )?;
        let search = text(page.search.as_deref().unwrap_or(""), 0, 200)?;
        let (limit, offset) = page.fetch_bounds()?;
        let selection = if managing {
            projection()
        } else {
            "to_jsonb(c)-'handled_at'-'handled_by'-'submitted_ip'-'deleted_by'-'submission_key'-'comment_evidence'"
                .into()
        };
        let rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT {selection}{JOINS} WHERE c.deleted_at IS NULL AND ($8::text IS NULL OR c.kind=$8) AND c.school_id=$1 AND ($2 OR c.account_id=$3) AND ($4::text IS NULL OR $4='' OR c.state=$4) AND (c.content ILIKE '%'||$5||'%' OR ($2 AND ({TITLE} ILIKE '%'||$5||'%' OR (p.visibility<>'deleted' AND (forum_has_permission($3,$1,'content.post.read') OR (linjian_post_public(p))) AND (p.title ILIKE '%'||$5||'%' OR p.content ILIKE '%'||$5||'%')) OR {REPORTER} ILIKE '%'||$5||'%')))
            AND ($9::text IS NULL OR ({TARGET})=$9) AND ($10::date IS NULL OR c.created_at >= ($10::date::timestamp AT TIME ZONE 'Asia/Shanghai'))
            AND ($11::date IS NULL OR c.created_at < (($11::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai'))
            AND ($12::uuid IS NULL OR c.comment_id=$12) ORDER BY c.created_at DESC,c.id DESC LIMIT $6 OFFSET $7")))
            .bind(school).bind(managing).bind(a.id).bind(page.status).bind(search).bind(limit).bind(offset).bind(page.kind)
            .bind(page.target_type).bind(page.created_from).bind(page.created_to).bind(page.comment_id).fetch_all(&self.0).await?;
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
            "SELECT to_jsonb(c)-'comment_evidence' FROM cases c WHERE school_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE",
        )
        .bind(school)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::Conflict)?;
        if previous["revision"].as_i64() != Some(input.revision) {
            return Err(Error::Conflict);
        }
        if previous["kind"] == "report" && previous["state"] != "open" &&
            sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM report_dispositions WHERE school_id=$1 AND case_id=$2)")
                .bind(school).bind(id).fetch_one(&mut *tx).await? {
            return Err(Error::Conflict);
        }
        if let (Some(action), Some(revision)) = (input.comment_action, input.comment_revision) {
            let comment = previous["comment_id"]
                .as_str()
                .and_then(|id| Uuid::parse_str(id).ok())
                .ok_or_else(|| Error::Invalid("案件目标不是评论".into()))?;
            if previous["state"] != "open" {
                return Err(Error::Conflict);
            }
            super::comments::moderate_comment(
                &mut tx,
                a,
                school,
                comment,
                super::comments::CommentDisposition {
                    revision,
                    visibility: match action {
                        CaseCommentAction::Hide => {
                            Some(crate::community::domain::CommentVisibility::Hidden)
                        }
                        CaseCommentAction::Delete => None,
                    },
                    reason: Some(&input.resolution),
                    case_id: Some(id),
                    disposition_id: None,
                },
            )
            .await?;
        }
        if input.comment_action.is_some()
            || previous["state"] != input.state.as_str()
            || previous["resolution"] != input.resolution
        {
            sqlx::query("UPDATE cases SET state=$3,resolution=$4,handled_at=clock_timestamp(),updated_at=clock_timestamp(),handled_by=$5,revision=revision+1 WHERE school_id=$1 AND id=$2")
                .bind(school).bind(id).bind(input.state.as_str()).bind(&input.resolution).bind(a.id).execute(&mut *tx).await?;
            let current = management(&mut tx, a, school, id, false).await?;
            crate::audit::south::adapter::postgres::record(&mut tx,a,school,"case.resolve",id,json!({"previous_state":previous["state"],"state":current.record.state,"previous_revision":previous["revision"],"revision":current.record.revision,"previous_handled_at":previous["handled_at"],"handled_at":current.handled_at})).await?;
        }
        let current = management(&mut tx, a, school, id, false).await?;
        tx.commit().await?;
        Ok(current)
    }
}

impl Repository {
    pub async fn report_comment(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        mut input: CommentReportInput,
    ) -> Result<Value> {
        input.validate()?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school).await?;
        let existing = "SELECT jsonb_build_object('id',id,'state',state) FROM cases
            WHERE school_id=$1 AND account_id=$2 AND comment_id=$3 AND state='open' AND deleted_at IS NULL";
        if let Some(receipt) = sqlx::query_scalar(existing)
            .bind(school)
            .bind(actor.id)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
        {
            return Ok(receipt);
        }
        super::comments::lock_live_post(&mut tx, school, id).await?;
        sqlx::query("SELECT id FROM comments WHERE school_id=$1 AND id=$2 FOR UPDATE")
            .bind(school)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Error::NotFound)?;
        if let Some(receipt) = sqlx::query_scalar(existing)
            .bind(school)
            .bind(actor.id)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
        {
            return Ok(receipt);
        }
        let receipt = sqlx::query_scalar("INSERT INTO cases(id,school_id,account_id,kind,post_id,comment_id,reason_category,content,comment_evidence)
            SELECT $4,c.school_id,$2,'report',c.post_id,c.id,$5,$6,
                jsonb_build_object('comment_id',c.id,'post_id',c.post_id,'root_id',c.root_id,
                    'content',c.content,'revision',c.revision,'captured_at',clock_timestamp())
            FROM comments c WHERE c.school_id=$1 AND c.id=$3 AND c.author_id<>$2 AND c.audit_status='approved'
                AND linjian_comment_list_readable(c,$2) AND NOT linjian_comment_disliked($1,$3,$2)
            RETURNING jsonb_build_object('id',id,'state',state)")
            .bind(school).bind(actor.id).bind(id).bind(Uuid::now_v7()).bind(input.reason_category.as_str()).bind(input.description)
            .fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        tx.commit().await?;
        Ok(receipt)
    }

    pub async fn case(&self, a: &Actor, s: Uuid, v: ReportInput) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let post = v.post_id;
        sqlx::query("SELECT id FROM posts WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND (author_id=$3 OR $4 OR (linjian_post_public(posts))) FOR SHARE")
            .bind(s).bind(post).bind(a.id).bind(a.has_permission(s,"content.post.read")).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let item=sqlx::query_scalar("INSERT INTO cases(id,school_id,account_id,kind,post_id,content,contact,images) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING to_jsonb(cases)-'handled_at'-'handled_by'-'submitted_ip'-'deleted_by'-'submission_key'").bind(Uuid::now_v7()).bind(s).bind(a.id).bind("report").bind(post).bind(&v.content).bind(&v.contact).bind(json!(v.images)).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        Ok(item)
    }
}

impl crate::community::south::port::CaseStore for Repository {
    async fn report_queue(
        &self,
        actor: &Actor,
        school: Uuid,
        query: crate::community::domain::case::ReportQueueQuery,
    ) -> Result<Value> {
        super::report_workbench::queue(self, actor, school, query).await
    }
    async fn report_workbench(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        super::report_workbench::detail(self, actor, school, id).await
    }
    async fn dispose_report(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: crate::community::domain::case::DispositionInput,
    ) -> Result<(Value, bool)> {
        super::report_workbench::dispose(self, actor, school, id, input).await
    }
    async fn case_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
    ) -> Result<CaseManagementView> {
        Repository::case_detail(self, actor, school, id).await
    }
    async fn report_comment(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: CommentReportInput,
    ) -> Result<Value> {
        Repository::report_comment(self, actor, school, id, input).await
    }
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
