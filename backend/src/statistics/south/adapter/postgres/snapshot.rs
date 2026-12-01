use super::*;

impl Repository {
    pub(super) async fn snapshot(
        &self,
        a: &Actor,
        school: Option<Uuid>,
        id: Uuid,
    ) -> Result<Report> {
        let mut tx = self.0.begin().await?;
        authorize(&mut tx, a, school, "statistics.school.export").await?;
        let result:Option<Value>=sqlx::query_scalar("SELECT result FROM statistics_snapshots WHERE id=$1 AND owner_id=$2 AND school_id IS NOT DISTINCT FROM $3 AND expires_at>now()").bind(id).bind(a.id).bind(school).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        serde_json::from_value(result.ok_or(Error::Invalid(
            "这份报告暂时无法导出，请刷新报告后重试".into(),
        ))?)
        .map_err(|_| Error::Unavailable)
    }
}
