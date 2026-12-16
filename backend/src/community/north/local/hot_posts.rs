use super::Service;
use crate::{
    business::{Actor, Result},
    community::{
        domain::hot_posts::{
            AdminCommand, HotPostPolicy, HotPostsQuery, HotPostsResult, PeriodRequest,
        },
        south::port::{HotRankingStore, PostQueries},
    },
};
use uuid::Uuid;

impl<R: PostQueries> Service<R> {
    pub async fn hot_posts(
        &self,
        actor: &Actor,
        school: Uuid,
        query: HotPostsQuery,
    ) -> Result<HotPostsResult> {
        actor.authorize(school, "member")?;
        query.validate()?;
        self.0
            .hot_posts(actor, school, query, HotPostPolicy::default())
            .await
    }
}

impl<R: HotRankingStore> Service<R> {
    pub async fn display_hot_posts(
        &self,
        actor: &Actor,
        school: Uuid,
        period: PeriodRequest,
        limit: Option<u8>,
    ) -> Result<HotPostsResult> {
        actor.authorize(school, "member")?;
        if let Some(limit) = limit {
            HotPostsQuery { limit }.validate()?;
        }
        self.0.display_hot_posts(actor, school, period, limit).await
    }

    pub async fn manage_hot_ranking(
        &self,
        actor: &Actor,
        school: Uuid,
        command: AdminCommand,
    ) -> Result<serde_json::Value> {
        let writing = matches!(
            command,
            AdminCommand::SaveSettings(_)
                | AdminCommand::Save(..)
                | AdminCommand::Withdraw(..)
                | AdminCommand::Preview(_, true)
        );
        actor.permission(
            school,
            if writing {
                "operation.hot-ranking.manage"
            } else {
                "operation.hot-ranking.read"
            },
        )?;
        self.0.manage_hot_ranking(actor, school, command).await
    }
}
