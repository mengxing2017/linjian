use super::secrets;
use crate::business::{Actor, Error, Page, Result, require, text};
use crate::media::south::adapter::filesystem::{Files, digest};
use crate::school_changes::{
    domain::{calendar::review_deadline, policy::Policy},
    south::adapter::private_files,
};
use crate::schools::south::adapter::postgres::permissions::authorize;
use crate::verifications::domain::{
    Decision, DecisionScope, REVIEW_PERMISSIONS, Submission, expires_at, own_school,
};
use crate::verifications::south::port::{ApplicationStore, MaintenanceStore, QualificationStore};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use std::sync::Arc;
use tokio::sync::{OnceCell, Semaphore};
use uuid::Uuid;

#[derive(Clone)]
pub struct Repository {
    pool: PgPool,
    public: Files,
    policy: Arc<Policy>,
    files: Arc<OnceCell<Files>>,
    decode: Arc<Semaphore>,
}

impl Repository {
    pub fn new(pool: PgPool, public: Files, mut policy: Policy) -> Self {
        policy.private_root = public
            .config
            .storage
            .filesystem_root
            .join(".verification-materials");
        policy.review_working_days = 3;
        Self {
            pool,
            public,
            policy: Arc::new(policy),
            files: Arc::new(OnceCell::new()),
            decode: Arc::new(Semaphore::new(2)),
        }
    }

    async fn files(&self) -> Result<&Files> {
        self.files
            .get_or_try_init(|| async {
                let policy = self.policy.clone();
                let public = self.public.clone();
                tokio::task::spawn_blocking(move || {
                    private_files::open_in_namespace(&policy, &public, ".verification-materials")
                })
                .await
                .map_err(|_| Error::Unavailable)?
            })
            .await
    }

    async fn guard(tx: &mut Transaction<'_, Postgres>, actor: &Actor, school: Uuid) -> Result<()> {
        if crate::school_changes::south::adapter::postgres::own_session(tx, actor).await?
            != Some(school)
        {
            return Err(Error::Forbidden);
        }
        Ok(())
    }
}

async fn school_kinds(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
) -> Result<Vec<&'static str>> {
    let mut kinds = Vec::new();
    for (kind, permission) in REVIEW_PERMISSIONS {
        match authorize(tx, actor, school, permission).await {
            Ok(()) => kinds.push(kind),
            Err(Error::Forbidden) => (),
            Err(error) => return Err(error),
        }
    }
    if kinds.is_empty() {
        return Err(Error::Forbidden);
    }
    Ok(kinds)
}

async fn school_document(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    id: Uuid,
    kinds: &[&str],
) -> Result<Value> {
    sqlx::query_scalar("SELECT CASE WHEN status='pending' THEN document ELSE document || '{\"business\":null}'::jsonb END FROM verification_application_documents WHERE id=$1 AND school_id=$2 AND kind=ANY($3)")
        .bind(id).bind(school).bind(kinds).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)
}

async fn review_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    id: Uuid,
    action: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO verification_audit(application_id,actor_id,action) VALUES($1,$2,$3)")
        .bind(id)
        .bind(actor.id)
        .bind(action)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

impl ApplicationStore for Repository {
    fn policy(&self) -> Value {
        json!({
            "id": "v1",
            "max_student_images": 3,
            "max_image_bytes": self.policy.max_file_bytes
        })
    }
    async fn upload(
        &self,
        actor: &Actor,
        school: Uuid,
        purpose: &str,
        bytes: Vec<u8>,
    ) -> Result<Value> {
        require(
            matches!(purpose, "student" | "license" | "portrait" | "emblem"),
            "材料用途无效",
        )?;
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        let bytes = private_files::normalize(bytes, &self.policy, permit).await?;
        let files = self.files().await?;
        let id = Uuid::new_v4();
        let mut tx = self.pool.begin().await?;
        Self::guard(&mut tx, actor, school).await?;
        let unbound: i64 = sqlx::query_scalar("SELECT count(*) FROM verification_materials WHERE account_id=$1 AND application_id IS NULL AND delete_at>now()")
            .bind(actor.id).fetch_one(&mut *tx).await?;
        if unbound >= 15 {
            return Err(Error::ResourceLimited);
        }
        let expires: DateTime<Utc> = sqlx::query_scalar("INSERT INTO verification_materials(id,school_id,account_id,purpose,store_id,size_bytes,hash,delete_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '72 hours') RETURNING delete_at")
            .bind(id).bind(school).bind(actor.id).bind(purpose).bind(files.store_id).bind(bytes.len() as i64).bind(digest(&bytes)).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        files.write(id, bytes).await?;
        sqlx::query("UPDATE verification_materials SET ready=true WHERE id=$1")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(json!({"id":id,"purpose":purpose,"expires_at":expires}))
    }
    async fn list(
        &self,
        owner: Option<(Uuid, Uuid)>,
        school: Option<Uuid>,
        page: &Page,
    ) -> Result<Vec<Value>> {
        let (limit, offset) = page.fetch_bounds()?;
        let status = page
            .status
            .as_deref()
            .or(if owner.is_none() {
                Some("pending")
            } else {
                None
            })
            .filter(|value| !value.is_empty());
        let (account, owner_school) = owner
            .map(|(account, school)| (Some(account), Some(school)))
            .unwrap_or_default();
        sqlx::query_scalar("SELECT document FROM verification_application_documents WHERE ($1::uuid IS NULL OR account_id=$1) AND ($2::uuid IS NULL OR school_id=$2) AND ($3::text IS NULL OR status=$3) AND ($4::text IS NULL OR kind=$4) ORDER BY submitted_at DESC,id DESC LIMIT $5 OFFSET $6")
            .bind(account).bind(owner_school.or(school)).bind(status).bind(&page.kind).bind(limit).bind(offset).fetch_all(&self.pool).await.map_err(Into::into)
    }
    async fn detail(&self, id: Uuid, owner: Option<(Uuid, Uuid)>) -> Result<Value> {
        let (account, school) = owner
            .map(|(account, school)| (Some(account), Some(school)))
            .unwrap_or_default();
        sqlx::query_scalar("SELECT document FROM verification_application_documents WHERE id=$1 AND ($2::uuid IS NULL OR (account_id=$2 AND school_id=$3))")
            .bind(id).bind(account).bind(school).fetch_optional(&self.pool).await?.ok_or(Error::NotFound)
    }
    async fn school_list(&self, actor: &Actor, school: Uuid, page: &Page) -> Result<Vec<Value>> {
        let mut tx = self.pool.begin().await?;
        let mut kinds = school_kinds(&mut tx, actor, school).await?;
        if let Some(kind) = page.kind.as_deref().filter(|kind| !kind.is_empty()) {
            require(
                REVIEW_PERMISSIONS.iter().any(|(known, _)| *known == kind),
                "认证类型无效",
            )?;
            kinds.retain(|allowed| *allowed == kind);
            if kinds.is_empty() {
                return Err(Error::Forbidden);
            }
        }
        let (limit, offset) = page.fetch_bounds()?;
        let status = page
            .status
            .as_deref()
            .or(Some("pending"))
            .filter(|status| !status.is_empty());
        let items = sqlx::query_scalar("SELECT document || '{\"business\":null,\"materials\":[]}'::jsonb FROM verification_application_documents WHERE school_id=$1 AND kind=ANY($2) AND ($3::text IS NULL OR status=$3) ORDER BY submitted_at DESC,id DESC LIMIT $4 OFFSET $5")
            .bind(school).bind(kinds).bind(status).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(items)
    }
    async fn school_detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        let mut tx = self.pool.begin().await?;
        let kinds = school_kinds(&mut tx, actor, school).await?;
        let document = school_document(&mut tx, school, id, &kinds).await?;
        tx.commit().await?;
        Ok(document)
    }
    async fn school_preview(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        material: Uuid,
    ) -> Result<Vec<u8>> {
        let mut tx = self.pool.begin().await?;
        let kinds = school_kinds(&mut tx, actor, school).await?;
        let (store, size, hash): (Uuid, i64, String) = sqlx::query_as("SELECT m.store_id,m.size_bytes,m.hash FROM verification_applications v JOIN verification_materials m ON m.application_id=v.id AND m.school_id=v.school_id WHERE v.id=$1 AND v.school_id=$2 AND v.kind=ANY($3) AND m.id=$4 AND m.ready AND v.status='pending' AND v.deadline>statement_timestamp()")
            .bind(id).bind(school).bind(kinds).bind(material).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let bytes = self
            .files()
            .await?
            .read(store, material, size, hash)
            .await?;
        review_audit(&mut tx, actor, id, "school_material_viewed").await?;
        tx.commit().await?;
        Ok(bytes)
    }
    async fn school_student_number(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        let mut tx = self.pool.begin().await?;
        if !school_kinds(&mut tx, actor, school)
            .await?
            .contains(&"student")
        {
            return Err(Error::NotFound);
        }
        let encrypted: Vec<u8> = sqlx::query_scalar("SELECT number_cipher FROM verification_applications WHERE id=$1 AND school_id=$2 AND kind='student' AND status='pending' AND deadline>statement_timestamp() AND number_cipher IS NOT NULL")
            .bind(id).bind(school).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let number = secrets::decrypt(id, encrypted)?;
        review_audit(&mut tx, actor, id, "school_student_number_viewed").await?;
        tx.commit().await?;
        Ok(json!({"id":id,"student_number":number}))
    }
    async fn submit(&self, actor: &Actor, school: Uuid, mut input: Submission) -> Result<Value> {
        let student = input.kind == "student";
        require(student || input.kind == "merchant", "认证类型无效")?;
        require(
            (1..=3).contains(&input.materials.len()),
            "请上传本次认证材料",
        )?;
        input.materials.sort_unstable();
        if student {
            require(input.business.is_none(), "学生认证无需商家资料")?;
            input.student_number = Some(text(
                input.student_number.as_deref().unwrap_or_default(),
                1,
                64,
            )?);
        } else {
            require(input.student_number.is_none(), "商家认证无需学号")?;
            input
                .business
                .as_mut()
                .ok_or_else(|| Error::Invalid("请填写营业执照信息".into()))?
                .validate()?;
        }
        let submission_digest = if student {
            let payload = serde_json::to_vec(&input).map_err(|_| Error::Unavailable)?;
            secrets::digest(
                school,
                &[b"submission:".as_slice(), payload.as_slice()].concat(),
            )?
        } else {
            use sha2::{Digest, Sha256};
            Sha256::digest(serde_json::to_vec(&input).map_err(|_| Error::Unavailable)?).to_vec()
        };
        let mut tx = self.pool.begin().await?;
        Self::guard(&mut tx, actor, school).await?;
        if let Some((owner, previous_school, previous_digest)) = sqlx::query_as::<_, (Uuid, Uuid, Option<Vec<u8>>)>("SELECT account_id,school_id,submission_digest FROM verification_applications WHERE id=$1")
            .bind(input.id).fetch_optional(&mut *tx).await? {
            if owner != actor.id || previous_school != school || previous_digest.as_deref() != Some(submission_digest.as_slice()) { return Err(Error::Conflict); }
            tx.commit().await?;
            return self.detail(input.id, Some((actor.id, school))).await;
        }
        let now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *tx)
            .await?;
        Self::expire(&mut tx, Some(actor.id)).await?;
        let (number_digest, number_cipher) = if let Some(number) = &input.student_number {
            let hash = secrets::digest(school, number.as_bytes())?;
            Self::check_number(&mut tx, actor.id, school, &hash).await?;
            let active: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM verification_qualifications WHERE school_id=$1 AND account_id=$2 AND kind='student' AND expires_at>clock_timestamp())")
                .bind(school).bind(actor.id).fetch_one(&mut *tx).await?;
            require(!active, "当前学生认证仍有效")?;
            (Some(hash), Some(secrets::encrypt(input.id, number)?))
        } else {
            (None, None)
        };
        let material: Vec<(String, String)> = sqlx::query_as("SELECT purpose,hash FROM verification_materials WHERE id=ANY($1) AND school_id=$2 AND account_id=$3 AND application_id IS NULL AND ready AND delete_at>clock_timestamp() FOR UPDATE")
            .bind(&input.materials).bind(school).bind(actor.id).fetch_all(&mut *tx).await?;
        require(
            material.len() == input.materials.len(),
            "材料不可用，请重新上传",
        )?;
        let mut purposes: Vec<_> = material
            .iter()
            .map(|(purpose, _)| purpose.as_str())
            .collect();
        purposes.sort_unstable();
        require(
            if student {
                purposes.iter().all(|purpose| *purpose == "student")
            } else {
                purposes == ["emblem", "license", "portrait"]
            },
            "认证材料不完整",
        )?;
        if !student {
            let identification: Vec<_> = material
                .iter()
                .filter(|(purpose, _)| purpose != "license")
                .map(|(_, hash)| hash)
                .collect();
            require(
                identification[0] != identification[1],
                "请分别上传身份证人像面和国徽面",
            )?;
        }
        let business = input
            .business
            .as_ref()
            .map(|value| serde_json::to_value(value).map_err(|_| Error::Unavailable))
            .transpose()?;
        sqlx::query("INSERT INTO verification_applications(id,school_id,account_id,kind,submitted_at,deadline,business,number_digest,number_cipher,submission_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)")
            .bind(input.id).bind(school).bind(actor.id).bind(&input.kind).bind(now).bind(review_deadline(now,&self.policy)?).bind(business).bind(number_digest).bind(number_cipher).bind(submission_digest).execute(&mut *tx).await?;
        sqlx::query("UPDATE verification_materials SET application_id=$1 WHERE id=ANY($2)")
            .bind(input.id)
            .bind(&input.materials)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.detail(input.id, Some((actor.id, school))).await
    }
    async fn decide(
        &self,
        actor: &Actor,
        id: Uuid,
        input: Decision,
        scope: DecisionScope,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await?;
        let school_scope = match scope {
            DecisionScope::School(school) => {
                Some((school, school_kinds(&mut tx, actor, school).await?))
            }
            DecisionScope::Platform => {
                actor.platform()?;
                None
            }
            DecisionScope::Owner => None,
        };
        let (account, school, kind): (Uuid, Uuid, String) = sqlx::query_as(
            "SELECT account_id,school_id,kind FROM verification_applications WHERE id=$1 AND ($2::uuid IS NULL OR (school_id=$2 AND kind=ANY($3)))",
        )
        .bind(id)
        .bind(school_scope.as_ref().map(|(school, _)| *school))
        .bind(school_scope.as_ref().map(|(_, kinds)| kinds.as_slice()))
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
        let own = matches!(scope, DecisionScope::Owner);
        if own {
            if actor.id != account || own_school(actor)? != school {
                return Err(Error::NotFound);
            }
            Self::guard(&mut tx, actor, school).await?;
        } else {
            let bound: Option<Uuid> = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1 AND lifecycle_state='active' FOR UPDATE").bind(account).fetch_optional(&mut *tx).await?.flatten();
            if bound != Some(school) {
                return Err(Error::Conflict);
            }
        }
        let deadline: DateTime<Utc> = sqlx::query_scalar("SELECT deadline FROM verification_applications WHERE id=$1 AND revision=$2 AND school_id=$3 AND kind=$4 AND status='pending' FOR UPDATE")
            .bind(id).bind(input.revision).bind(school).bind(&kind).fetch_optional(&mut *tx).await?.ok_or(Error::Conflict)?;
        let now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *tx)
            .await?;
        if deadline <= now {
            return Err(Error::Conflict);
        }
        let outcome = if own {
            "withdrawn"
        } else {
            input.decision.as_str()
        };
        require(
            matches!(outcome, "approved" | "rejected" | "withdrawn")
                && (own || outcome != "withdrawn"),
            "审核决定无效",
        )?;
        let reason = if outcome == "rejected" {
            Some(text(input.reason.as_deref().unwrap_or_default(), 1, 500)?)
        } else {
            None
        };
        if outcome == "approved" {
            let intact: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM verification_materials WHERE application_id=$1 AND ready",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
            require(
                if kind == "student" {
                    intact > 0
                } else {
                    intact == 3
                },
                "认证材料不可用",
            )?;
            if kind == "student" {
                let hash: Vec<u8> = sqlx::query_scalar(
                    "SELECT number_digest FROM verification_applications WHERE id=$1",
                )
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
                Self::check_number(&mut tx, account, school, &hash).await?;
                let result = sqlx::query("INSERT INTO verification_student_numbers(school_id,digest,account_id,application_id,ciphertext) SELECT school_id,number_digest,account_id,id,number_cipher FROM verification_applications WHERE id=$1 ON CONFLICT(school_id,digest) DO UPDATE SET application_id=excluded.application_id,ciphertext=excluded.ciphertext WHERE verification_student_numbers.account_id=excluded.account_id")
                    .bind(id).execute(&mut *tx).await?;
                require(result.rows_affected() == 1, "该学号已有认证记录")?;
            }
            sqlx::query("INSERT INTO verification_qualifications(id,school_id,account_id,kind,approved_at,expires_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(school_id,account_id,kind) DO UPDATE SET id=excluded.id,approved_at=excluded.approved_at,expires_at=excluded.expires_at")
                .bind(id).bind(school).bind(account).bind(&kind).bind(now).bind(expires_at(now,&kind)?).execute(&mut *tx).await?;
        }
        sqlx::query("UPDATE verification_applications SET status=$2,reason=$3,closed_at=$4,decided_by=$5,revision=revision+1,number_digest=NULL,submission_digest=NULL,number_cipher=CASE WHEN $2='approved' THEN NULL ELSE number_cipher END WHERE id=$1")
            .bind(id).bind(outcome).bind(&reason).bind(now).bind(actor.id).execute(&mut *tx).await?;
        sqlx::query("UPDATE verification_materials SET delete_at=$2+interval '72 hours' WHERE application_id=$1").bind(id).bind(now).execute(&mut *tx).await?;
        if let Some((school, kinds)) = school_scope {
            let action = if outcome == "approved" {
                "school_approved"
            } else {
                "school_rejected"
            };
            review_audit(&mut tx, actor, id, action).await?;
            let document = school_document(&mut tx, school, id, &kinds).await?;
            tx.commit().await?;
            return Ok(document);
        }
        tx.commit().await?;
        self.detail(id, own.then_some((account, school))).await
    }
    async fn preview(&self, id: Uuid, owner: Option<(Uuid, Uuid)>) -> Result<Vec<u8>> {
        let (account, school) = owner
            .map(|(account, school)| (Some(account), Some(school)))
            .unwrap_or_default();
        let (store,size,hash): (Uuid,i64,String) = sqlx::query_as("SELECT m.store_id,m.size_bytes,m.hash FROM verification_materials m LEFT JOIN verification_applications v ON v.id=m.application_id WHERE m.id=$1 AND m.ready AND ($2::uuid IS NULL OR (m.account_id=$2 AND m.school_id=$3)) AND ((m.application_id IS NULL AND $2 IS NOT NULL AND m.delete_at>statement_timestamp()) OR (v.status='pending' AND v.deadline>statement_timestamp()))")
            .bind(id).bind(account).bind(school).fetch_optional(&self.pool).await?.ok_or(Error::NotFound)?;
        self.files().await?.read(store, id, size, hash).await
    }
    async fn student_number(&self, actor: &Actor, id: Uuid) -> Result<Value> {
        actor.platform()?;
        let mut tx = self.pool.begin().await?;
        let encrypted: Vec<u8> = sqlx::query_scalar("SELECT coalesce(n.ciphertext,CASE WHEN v.status='pending' AND v.deadline>statement_timestamp() THEN v.number_cipher END) FROM verification_applications v LEFT JOIN verification_student_numbers n ON n.application_id=v.id WHERE v.id=$1")
            .bind(id).fetch_optional(&mut *tx).await?.flatten().ok_or(Error::NotFound)?;
        let number = secrets::decrypt(id, encrypted)?;
        sqlx::query("INSERT INTO verification_audit(application_id,actor_id,action) VALUES($1,$2,'student_number_viewed')").bind(id).bind(actor.id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(json!({"id":id,"student_number":number}))
    }
}

impl QualificationStore for Repository {
    async fn qualifications(&self, actor: &Actor, school: Uuid) -> Result<Vec<Value>> {
        sqlx::query_scalar("SELECT jsonb_build_object('id',id,'kind',kind,'expires_at',expires_at) FROM verification_qualifications WHERE school_id=$1 AND account_id=$2 AND expires_at>statement_timestamp() ORDER BY kind")
            .bind(school).bind(actor.id).fetch_all(&self.pool).await.map_err(Into::into)
    }
    async fn remove(
        &self,
        actor: &Actor,
        id: Uuid,
        school: Option<Uuid>,
        reason: Option<&str>,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let account: Uuid =
            sqlx::query_scalar("SELECT account_id FROM verification_qualifications WHERE id=$1")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(Error::NotFound)?;
        if let Some(school) = school {
            if actor.id != account {
                return Err(Error::NotFound);
            }
            Self::guard(&mut tx, actor, school).await?;
        } else {
            actor.platform()?;
            sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
                .bind(account)
                .execute(&mut *tx)
                .await?;
        }
        let (kind, affected_school): (String, Uuid) = sqlx::query_as("DELETE FROM verification_qualifications WHERE id=$1 AND ($2::uuid IS NULL OR (school_id=$2 AND kind='merchant')) RETURNING kind,school_id")
            .bind(id).bind(school).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if kind == "student" {
            sqlx::query(
                "DELETE FROM verification_student_numbers WHERE account_id=$1 AND school_id=$2",
            )
            .bind(account)
            .bind(affected_school)
            .execute(&mut *tx)
            .await?;
        }
        if school.is_some() {
            sqlx::query("UPDATE verification_applications SET business=NULL WHERE account_id=$1 AND school_id=$2 AND kind='merchant' AND status='approved'").bind(account).bind(affected_school).execute(&mut *tx).await?;
            sqlx::query("WITH withdrawn AS (UPDATE verification_applications SET status='withdrawn',closed_at=statement_timestamp(),revision=revision+1,submission_digest=NULL WHERE account_id=$1 AND school_id=$2 AND kind='merchant' AND status='pending' RETURNING id,closed_at) UPDATE verification_materials m SET delete_at=withdrawn.closed_at+interval '72 hours' FROM withdrawn WHERE m.application_id=withdrawn.id")
                .bind(account).bind(affected_school).execute(&mut *tx).await?;
        }
        sqlx::query("INSERT INTO verification_audit(application_id,actor_id,action,reason) VALUES($1,$2,$3,$4)")
            .bind(id).bind(actor.id).bind(if school.is_some(){"cancelled"}else{"revoked"}).bind(reason).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}

impl MaintenanceStore for Repository {
    async fn cleanup(&self) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        Self::expire(&mut tx, None).await?;
        sqlx::query("UPDATE verification_applications SET number_cipher=NULL,number_digest=NULL,submission_digest=NULL WHERE status IN ('rejected','withdrawn') AND number_cipher IS NOT NULL AND closed_at+interval '72 hours'<=statement_timestamp()")
            .execute(&mut *tx).await?;
        Self::release_expired_unavailable_numbers(&mut tx, None).await?;
        tx.commit().await?;
        let mut tx = self.pool.begin().await?;
        let items: Vec<(Uuid,Uuid)> = sqlx::query_as("SELECT m.id,m.store_id FROM verification_materials m LEFT JOIN verification_applications v ON v.id=m.application_id WHERE (m.application_id IS NULL OR v.status<>'pending') AND m.delete_at<=statement_timestamp() ORDER BY m.delete_at LIMIT 100 FOR UPDATE OF m SKIP LOCKED")
            .fetch_all(&mut *tx).await?;
        let mut failure = None;
        if !items.is_empty() {
            let files = self.files().await?;
            for (id, store) in items {
                if let Err(error) = files.delete(store, id).await {
                    failure = Some(error);
                    continue;
                }
                sqlx::query("DELETE FROM verification_materials WHERE id=$1")
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        failure.map_or(Ok(()), Err)
    }
}

impl Repository {
    async fn check_number(
        tx: &mut Transaction<'_, Postgres>,
        account: Uuid,
        school: Uuid,
        hash: &[u8],
    ) -> Result<()> {
        Self::release_expired_unavailable_numbers(tx, Some((school, hash))).await?;
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT account_id FROM verification_student_numbers WHERE school_id=$1 AND digest=$2",
        )
        .bind(school)
        .bind(hash)
        .fetch_optional(&mut **tx)
        .await?;
        require(
            existing.is_none_or(|owner| owner == account),
            "该学号已有认证记录",
        )?;
        let different: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM verification_student_numbers WHERE school_id=$1 AND account_id=$2 AND digest<>$3)")
            .bind(school).bind(account).bind(hash).fetch_one(&mut **tx).await?;
        require(!different, "请使用原认证学号")
    }

    async fn expire(tx: &mut Transaction<'_, Postgres>, account: Option<Uuid>) -> Result<()> {
        sqlx::query("WITH expired AS (UPDATE verification_applications SET status='rejected',closed_at=deadline,reason='审核超时',revision=revision+1,number_digest=NULL,submission_digest=NULL WHERE status='pending' AND deadline<=statement_timestamp() AND ($1::uuid IS NULL OR account_id=$1) RETURNING id,closed_at) UPDATE verification_materials m SET delete_at=expired.closed_at+interval '72 hours' FROM expired WHERE m.application_id=expired.id")
            .bind(account).execute(&mut **tx).await?;
        Ok(())
    }

    async fn release_expired_unavailable_numbers(
        tx: &mut Transaction<'_, Postgres>,
        number: Option<(Uuid, &[u8])>,
    ) -> Result<()> {
        let (school, digest) = number
            .map(|(school, digest)| (Some(school), Some(digest)))
            .unwrap_or_default();
        sqlx::query("DELETE FROM verification_student_numbers n USING verification_qualifications q,accounts a
            WHERE n.application_id=q.id AND n.account_id=a.id AND q.expires_at<=statement_timestamp()
            AND ($1::uuid IS NULL OR (n.school_id=$1 AND n.digest=$2))
            AND (NOT a.active OR a.lifecycle_state<>'active' OR NOT EXISTS(
                SELECT 1 FROM miniapp_users u WHERE u.account_id=a.id
                AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal'))")
            .bind(school).bind(digest).execute(&mut **tx).await?;
        Ok(())
    }
}
