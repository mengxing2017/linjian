use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Metrics {
    pub posts: Option<i64>,
    pub miniapp_posts: Option<i64>,
    pub web_posts: Option<i64>,
    pub seed_posts: Option<i64>,
    pub unknown_posts: Option<i64>,
    pub comments: Option<i64>,
    pub post_authors: Option<i64>,
    pub comment_authors: Option<i64>,
    pub participants: Option<i64>,
    pub registrations: Option<i64>,
    pub cumulative_registrations: Option<i64>,
    pub new_participants: Option<i64>,
    pub active_users: Option<i64>,
    pub registered_participants: Option<i64>,
    pub daily_posts: Option<f64>,
    pub daily_comments: Option<f64>,
    pub comment_post_ratio: Option<f64>,
    pub new_participation_rate: Option<f64>,
    pub participation_rate: Option<f64>,
}
impl Metrics {
    pub fn ratios(&mut self) {
        fn ratio(a: Option<i64>, b: Option<i64>, scale: f64) -> Option<f64> {
            a.zip(b)
                .filter(|(_, b)| *b > 0)
                .map(|(a, b)| (a as f64 / b as f64 * scale * 10.).round() / 10.)
        }
        self.comment_post_ratio = ratio(self.comments, self.posts, 1.);
        self.new_participation_rate = ratio(self.new_participants, self.registrations, 100.);
        self.participation_rate = ratio(self.registered_participants, self.active_users, 100.);
    }
}
