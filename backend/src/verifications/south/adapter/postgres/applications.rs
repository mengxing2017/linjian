use super::*;

impl Repository {
    pub(super) async fn guard(
        tx: &mut Transaction<'_, Postgres>,
        actor: &Actor,
        school: Uuid,
    ) -> Result<()> {
        if crate::school_changes::south::adapter::postgres::own_session(tx, actor).await?
            != Some(school)
        {
            return Err(Error::Forbidden);
        }
        Ok(())
    }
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
        self.material_upload(actor, school, purpose, bytes).await
    }

    async fn list(
        &self,
        owner: Option<(Uuid, Uuid)>,
        school: Option<Uuid>,
        page: &Page,
    ) -> Result<Vec<Value>> {
        self.query_list(owner, school, page).await
    }

    async fn detail(&self, id: Uuid, owner: Option<(Uuid, Uuid)>) -> Result<Value> {
        self.query_detail(id, owner).await
    }

    async fn school_list(&self, actor: &Actor, school: Uuid, page: &Page) -> Result<Vec<Value>> {
        self.query_school_list(actor, school, page).await
    }

    async fn school_detail(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        self.query_school_detail(actor, school, id).await
    }

    async fn school_preview(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        material: Uuid,
    ) -> Result<Vec<u8>> {
        self.material_school_preview(actor, school, id, material)
            .await
    }

    async fn school_student_number(&self, actor: &Actor, school: Uuid, id: Uuid) -> Result<Value> {
        self.query_school_student_number(actor, school, id).await
    }

    async fn preview(&self, id: Uuid, owner: Option<(Uuid, Uuid)>) -> Result<Vec<u8>> {
        self.material_preview(id, owner).await
    }

    async fn student_number(&self, actor: &Actor, id: Uuid) -> Result<Value> {
        self.query_student_number(actor, id).await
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
}
