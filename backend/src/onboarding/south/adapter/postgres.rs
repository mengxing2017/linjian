use super::result_cipher;
mod avatar_upload;
use crate::{
    business::{Error, Result, hash, require, secret},
    miniapp_users::{
        domain::registration,
        south::{
            adapter::{
                postgres::Repository as MiniappUsers, registration_random::RegistrationRandom,
            },
            port::NicknameRandom,
        },
    },
    onboarding::{
        domain::{Command, CommandOutcome, LoginActivity, RegistrationAvatar, profile_hash},
        south::port::Store,
    },
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(pub PgPool);
impl Store for Repository {
    async fn upload_avatar(
        &self,
        ticket: &str,
        bytes: Vec<u8>,
        key: Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Value> {
        Repository::upload_avatar(self, ticket, bytes, key, files).await
    }
    async fn start(&self, app: &str, openid: &str) -> Result<Value> {
        let ticket = secret();
        let mut transaction = self.0.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
            .execute(&mut *transaction)
            .await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73109))")
            .bind(json!([app, openid]).to_string())
            .execute(&mut *transaction)
            .await?;
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM miniapp_onboarding_attempts WHERE app_id=$1 AND openid=$2 AND expires_at>now() AND NOT cancelled").bind(app).bind(openid).fetch_one(&mut *transaction).await?;
        if count >= 10 {
            return Err(Error::RateLimited);
        }
        let existing_key: Option<String> = sqlx::query_scalar("SELECT u.default_avatar_key FROM miniapp_users u JOIN miniapp_identities i ON i.account_id=u.account_id WHERE i.app_id=$1 AND i.openid=$2")
            .bind(app).bind(openid).fetch_optional(&mut *transaction).await?.flatten();
        let default_key = existing_key
            .map(Ok)
            .unwrap_or_else(crate::media::default_avatars::random_key)?;
        sqlx::query(
            "INSERT INTO miniapp_onboarding_attempts(token_hash,app_id,openid,default_avatar_key) VALUES($1,$2,$3,$4)",
        )
        .bind(hash(&ticket))
        .bind(app)
        .bind(openid)
        .bind(default_key)
        .execute(&mut *transaction)
        .await?;
        transaction.commit().await?;
        let mut result = self
            .command(
                "status",
                Command {
                    ticket,
                    acceptances: vec![],
                    school_id: None,
                    request_key: None,
                    profile: None,
                },
            )
            .await?
            .response;
        if let Some(profile) = result
            .get_mut("registration_profile")
            .and_then(Value::as_object_mut)
        {
            let mut connection = self.0.acquire().await?;
            let prefix = MiniappUsers::registration_nickname_prefix(&mut connection).await?;
            let nickname =
                registration::candidate(&prefix, RegistrationRandom::new()?.next_number()?)?;
            profile.insert("suggested_nickname".into(), json!(nickname));
        }
        Ok(result)
    }
    async fn schools(&self, query: &str, page: i64) -> Result<Vec<Value>> {
        Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name,'short_name',short_name,'province',province,'city',city) FROM schools WHERE active AND ($1='' OR strpos(lower(name||' '||short_name||' '||province||' '||city),lower($1))>0) ORDER BY name,id LIMIT 20 OFFSET $2").bind(query).bind((page-1)*20).fetch_all(&self.0).await?)
    }
    async fn command(&self, action: &str, input: Command) -> Result<CommandOutcome> {
        require(
            action == "complete" || input.profile.is_none(),
            "资料只能在完成入驻时提交",
        )?;
        let submitted_profile_hash = profile_hash(input.profile.as_ref())?;
        let mut transaction = self.0.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
            .execute(&mut *transaction)
            .await?;
        let hours =
            crate::media::config::Config::orphan_grace_hours_from_env().map_err(Error::Invalid)?;
        crate::media::south::adapter::lifecycle::configure(&mut transaction, hours).await?;
        let identity = sqlx::query("SELECT app_id,openid FROM miniapp_onboarding_attempts WHERE token_hash=$1 AND NOT cancelled AND expires_at>now()").bind(hash(&input.ticket)).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        let app: String = identity.get("app_id");
        let openid: String = identity.get("openid");
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,73109))")
            .bind(json!([app, openid]).to_string())
            .execute(&mut *transaction)
            .await?;
        let mut account: Option<Uuid> = sqlx::query_scalar(
            "SELECT account_id FROM miniapp_identities WHERE app_id=$1 AND openid=$2",
        )
        .bind(&app)
        .bind(&openid)
        .fetch_optional(&mut *transaction)
        .await?;
        if account.is_none() {
            crate::identity::south::adapter::postgres::lifecycle::registration_allowed(
                &mut transaction,
                &app,
                &openid,
            )
            .await?;
        }
        if let Some(account) = account {
            let (_, status, _) = crate::miniapp_users::south::adapter::postgres::lock_user(
                &mut transaction,
                account,
            )
            .await?;
            if status != "normal" {
                return Err(
                    crate::miniapp_users::south::adapter::postgres::banned_error(
                        &mut transaction,
                        account,
                    )
                    .await?,
                );
            }
            sqlx::query("SELECT id FROM accounts WHERE id=$1 AND active AND account_kind='ordinary' FOR UPDATE").bind(account).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        }
        let attempt = sqlx::query("SELECT *,result_expires_at>now() AS recoverable FROM miniapp_onboarding_attempts WHERE token_hash=$1 AND NOT cancelled AND expires_at>now() FOR UPDATE").bind(hash(&input.ticket)).fetch_optional(&mut *transaction).await?.ok_or(Error::Unauthorized)?;
        let default_key: String = match attempt.get::<Option<String>, _>("default_avatar_key") {
            Some(key) => key,
            None => {
                let key = crate::media::default_avatars::random_key()?;
                sqlx::query("UPDATE miniapp_onboarding_attempts SET default_avatar_key=$2 WHERE token_hash=$1")
                    .bind(hash(&input.ticket)).bind(&key).execute(&mut *transaction).await?;
                key
            }
        };
        if action == "cancel" {
            sqlx::query("UPDATE miniapp_onboarding_attempts SET cancelled=true,result=NULL WHERE token_hash=$1").bind(hash(&input.ticket)).execute(&mut *transaction).await?;
            transaction.commit().await?;
            return Ok(json!({"state":"cancelled"}).into());
        }
        if attempt.get::<bool, _>("completed") {
            if action == "complete"
                && attempt
                    .get::<Option<String>, _>("completion_profile_hash")
                    .as_deref()
                    != Some(&submitted_profile_hash)
            {
                return Err(Error::Conflict);
            }
            if action == "complete"
                && input.school_id.is_some()
                && input.school_id != attempt.get::<Option<Uuid>, _>("completion_school")
            {
                return Err(Error::Conflict);
            }
            if action == "complete"
                && attempt.get::<Option<String>, _>("completion_key")
                    != input.request_key.map(|key| key.to_string())
            {
                return Err(Error::Conflict);
            }
            if !attempt
                .get::<Option<bool>, _>("recoverable")
                .unwrap_or(false)
            {
                return Err(Error::Unauthorized);
            }
            let value =
                result_cipher::decrypt(&input.ticket, &attempt.get::<Vec<u8>, _>("result"))?;
            let session_valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions s JOIN accounts a ON a.id=s.account_id JOIN schools school ON school.id=a.bound_school_id AND school.active JOIN school_memberships m ON m.account_id=a.id AND m.school_id=school.id AND m.role<>'revoked' WHERE s.token_hash=$1 AND s.kind='miniapp' AND linjian_session_valid(s) AND a.bound_school_id=$2)").bind(hash(value["access_token"].as_str().ok_or(Error::Unauthorized)?)).bind(attempt.get::<Option<Uuid>,_>("completion_school")).fetch_one(&mut *transaction).await?;
            if !session_valid {
                return Err(Error::Unauthorized);
            }
            let login = if action == "complete" {
                Some(LoginActivity {
                    account: account.ok_or(Error::Unauthorized)?,
                    school: attempt
                        .get::<Option<Uuid>, _>("completion_school")
                        .ok_or(Error::Unauthorized)?,
                    event: input.request_key.ok_or(Error::Conflict)?,
                })
            } else {
                None
            };
            return Ok(CommandOutcome {
                response: value,
                login,
            });
        }
        sqlx::query("SELECT id FROM legal_document_catalog FOR SHARE")
            .execute(&mut *transaction)
            .await?;
        let documents: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',kind,'kind',kind,'revision',revision,'updated_at',updated_at) FROM legal_documents WHERE content IS NOT NULL ORDER BY kind DESC").fetch_all(&mut *transaction).await?;
        let previous: bool = if let Some(account) = account {
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_onboarding WHERE account_id=$1 AND completed_at IS NOT NULL)").bind(account).fetch_one(&mut *transaction).await?
        } else {
            false
        };
        if previous && input.profile.is_some() {
            return Err(Error::Forbidden);
        }
        if action == "confirm" && !previous {
            let new_account = account.is_none();
            for document in &documents {
                require(
                    input.acceptances.iter().any(|value| {
                        value.kind == document["kind"].as_str().unwrap_or("")
                            && Some(value.revision) == document["revision"].as_i64()
                    }),
                    "请重新阅读并勾选当前版本的全部协议",
                )?;
            }
            let id = crate::miniapp_users::south::adapter::postgres::Repository::register_in(
                &mut transaction,
                &app,
                &openid,
                crate::miniapp_users::south::adapter::registration_random::RegistrationRandom::new,
            )
            .await?;
            account = Some(id);
            if new_account {
                sqlx::query("UPDATE miniapp_users SET default_avatar_key=$2 WHERE account_id=$1")
                    .bind(id)
                    .bind(&default_key)
                    .execute(&mut *transaction)
                    .await?;
            }
            for document in &documents {
                sqlx::query("INSERT INTO miniapp_legal_acceptances(account_id,kind,revision) VALUES($1,$2,$3) ON CONFLICT DO NOTHING").bind(id).bind(document["kind"].as_str()).bind(document["revision"].as_i64()).execute(&mut *transaction).await?;
            }
            sqlx::query(
                "INSERT INTO miniapp_onboarding(account_id) VALUES($1) ON CONFLICT DO NOTHING",
            )
            .bind(id)
            .execute(&mut *transaction)
            .await?;
            sqlx::query("UPDATE miniapp_onboarding_attempts SET account_id=$2 WHERE token_hash=$1")
                .bind(hash(&input.ticket))
                .bind(id)
                .execute(&mut *transaction)
                .await?;
        }
        let mut accepted = Vec::<Value>::new();
        let mut bound: Option<Uuid> = None;
        if let Some(account) = account {
            bound = sqlx::query_scalar("SELECT bound_school_id FROM accounts WHERE id=$1")
                .bind(account)
                .fetch_one(&mut *transaction)
                .await?;
            accepted = sqlx::query_scalar("SELECT jsonb_build_object('kind',kind,'revision',revision) FROM miniapp_legal_acceptances WHERE account_id=$1").bind(account).fetch_all(&mut *transaction).await?;
        }
        let covered = previous
            || documents.iter().all(|document| {
                accepted.iter().any(|value| {
                    value["kind"] == document["kind"] && value["revision"] == document["revision"]
                })
            });
        if action == "complete" && covered {
            let account = account.ok_or(Error::Unauthorized)?;
            let school = bound
                .or(input.school_id)
                .ok_or_else(|| Error::Invalid("请选择学校".into()))?;
            if bound.is_some() && input.school_id.is_some_and(|value| value != school) {
                return Err(Error::Forbidden);
            }
            sqlx::query("SELECT id FROM schools WHERE id=$1 AND active FOR SHARE")
                .bind(school)
                .fetch_optional(&mut *transaction)
                .await?
                .ok_or(Error::SchoolUnavailable)?;
            let role: Option<String> = sqlx::query_scalar("SELECT role FROM school_memberships WHERE school_id=$1 AND account_id=$2 FOR SHARE").bind(school).bind(account).fetch_optional(&mut *transaction).await?;
            if role.as_deref() == Some("revoked") {
                return Err(Error::Forbidden);
            }
            if !previous {
                let profile = input
                    .profile
                    .as_ref()
                    .ok_or_else(|| Error::Invalid("请填写注册昵称".into()))?
                    .normalized()?;
                let avatar = match profile.avatar {
                    RegistrationAvatar::Default => None,
                    RegistrationAvatar::Uploaded { asset_id } => {
                        // Ownership, readiness, expiry and attempt binding are all trusted server state.
                        let eligible: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_onboarding_avatar_uploads x JOIN file_assets f ON f.id=x.asset_id JOIN miniapp_avatar_assets a ON a.id=f.id WHERE x.account_id=$1 AND x.attempt_hash=$2 AND x.asset_id=$3 AND f.owner_id=$1 AND a.owner_id=$1 AND f.purpose='avatar' AND f.school_id IS NULL AND f.state='ready' AND NOT f.ever_bound AND f.expires_at>now())")
                            .bind(account).bind(hash(&input.ticket)).bind(asset_id).fetch_one(&mut *transaction).await?;
                        require(eligible, "头像已失效或不属于本次入驻")?;
                        Some(asset_id)
                    }
                };
                let saved_default: Option<String> = sqlx::query_scalar(
                    "SELECT default_avatar_key FROM miniapp_users WHERE account_id=$1",
                )
                .bind(account)
                .fetch_one(&mut *transaction)
                .await?;
                let saved_default = saved_default.unwrap_or(default_key.clone());
                crate::media::default_avatars::bytes(&saved_default)?;
                sqlx::query("UPDATE miniapp_users SET nickname=$2,avatar_asset_id=$3,default_avatar_key=$4 WHERE account_id=$1")
                    .bind(account).bind(&profile.nickname).bind(avatar).bind(saved_default).execute(&mut *transaction).await?;
                sqlx::query("UPDATE accounts SET display_name=$2 WHERE id=$1")
                    .bind(account)
                    .bind(profile.nickname)
                    .execute(&mut *transaction)
                    .await?;
            }
            sqlx::query("UPDATE accounts SET bound_school_id=$2 WHERE id=$1")
                .bind(account)
                .bind(school)
                .execute(&mut *transaction)
                .await?;
            sqlx::query("INSERT INTO school_memberships(school_id,account_id,role) VALUES($1,$2,'member') ON CONFLICT(school_id,account_id) DO NOTHING").bind(school).bind(account).execute(&mut *transaction).await?;
            sqlx::query("UPDATE miniapp_users SET revision=revision+1,updated_at=now() WHERE account_id=$1 AND $2").bind(account).bind(bound.is_none()).execute(&mut *transaction).await?;
            sqlx::query("INSERT INTO miniapp_onboarding(account_id,completed_at) VALUES($1,now()) ON CONFLICT(account_id) DO UPDATE SET completed_at=coalesce(miniapp_onboarding.completed_at,excluded.completed_at)").bind(account).execute(&mut *transaction).await?;
            let mut result =
                crate::identity::south::adapter::postgres::Repository::miniapp_credentials_in(
                    &mut transaction,
                    account,
                    &app,
                )
                .await?;
            result["state"] = json!("ready");
            let key = input
                .request_key
                .ok_or_else(|| Error::Invalid("缺少提交标识".into()))?;
            sqlx::query("UPDATE miniapp_onboarding_attempts SET completed=true,completion_key=$2,result=$3,result_expires_at=now()+interval '2 minutes',completion_school=$4,completion_profile_hash=$5 WHERE token_hash=$1").bind(hash(&input.ticket)).bind(key.to_string()).bind(result_cipher::encrypt(&input.ticket,&result)?).bind(school).bind(submitted_profile_hash).execute(&mut *transaction).await?;
            sqlx::query("INSERT INTO audit_events(id,actor_id,school_id,action,detail) VALUES($1,$2,$3,'onboarding.complete','{}')").bind(Uuid::now_v7()).bind(account).bind(school).execute(&mut *transaction).await?;
            transaction.commit().await?;
            return Ok(CommandOutcome {
                response: result,
                login: Some(LoginActivity {
                    account,
                    school,
                    event: key,
                }),
            });
        }
        let registration_profile = if !previous {
            let saved_key: Option<String> = if let Some(id) = account {
                sqlx::query_scalar(
                    "SELECT default_avatar_key FROM miniapp_users WHERE account_id=$1",
                )
                .bind(id)
                .fetch_one(&mut *transaction)
                .await?
            } else {
                None
            };
            Some(
                json!({"default_avatar_url":crate::media::default_avatars::url(saved_key.as_deref().unwrap_or(&default_key))?,"nickname_required":true,"upload_allowed":covered && attempt.get::<Option<Uuid>, _>("account_id").is_some() || covered && action == "confirm"}),
            )
        } else {
            None
        };
        let result = json!({"registration_profile":registration_profile,"state":if covered {"school_required"} else {"consent_required"},"ticket":input.ticket,"documents":documents,"accepted":accepted,"first_login":!previous,"school_id":bound,"expires_at":attempt.get::<chrono::DateTime<chrono::Utc>,_>("expires_at")});
        transaction.commit().await?;
        Ok(result.into())
    }
}
impl Repository {
    pub async fn cleanup(&self) -> Result<()> {
        sqlx::query("DELETE FROM miniapp_onboarding_avatar_uploads WHERE (account_id,request_key) IN (SELECT x.account_id,x.request_key FROM miniapp_onboarding_avatar_uploads x WHERE x.created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM miniapp_onboarding_attempts a WHERE a.token_hash=x.attempt_hash AND NOT a.cancelled AND NOT a.completed AND a.expires_at>now()) ORDER BY x.created_at LIMIT 1000 FOR UPDATE SKIP LOCKED)").execute(&self.0).await?;
        sqlx::query("UPDATE miniapp_onboarding_attempts SET result=NULL WHERE token_hash IN (SELECT token_hash FROM miniapp_onboarding_attempts WHERE result IS NOT NULL AND result_expires_at<now() LIMIT 1000 FOR UPDATE SKIP LOCKED)").execute(&self.0).await?;
        sqlx::query("DELETE FROM miniapp_onboarding_attempts WHERE token_hash IN (SELECT token_hash FROM miniapp_onboarding_attempts WHERE expires_at<now() OR cancelled ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(&self.0)
            .await?;
        Ok(())
    }
}
