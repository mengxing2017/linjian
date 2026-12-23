use super::model::{
    Agent, ModerationQuery, ModerationView, ModeratorGrant, ModeratorListQuery, OfficialStart,
    Query, Report, SendText, SettingsChange,
};
use uuid::Uuid;

pub enum ConversationsCommand {
    Create(Uuid),
    List(Query),
    Messages(Uuid, Query),
    Send(Uuid, SendText),
    Read(Uuid, i64),
    Preferences(Uuid, bool),
    Summary,
    OfficialList(Query),
    OfficialStart(OfficialStart),
    OfficialMessages(Uuid, Query),
    OfficialSend(Uuid, SendText),
    OfficialRead(Uuid, i64),
    GetAgent(Uuid),
    SetAgent(Uuid, Agent),
}

pub enum RelationshipsCommand {
    Relationships(Uuid, Query),
    Relationship(Uuid, Uuid),
    Block(Uuid, Uuid, bool),
}

pub enum ReportsCommand {
    Report(Report),
    Reports,
    Evidence(Uuid),
    Resolve(Uuid, String),
}

pub enum SettingsCommand {
    Availability,
    Settings,
    ChangeSettings(SettingsChange),
}

pub enum ModeratorAccessCommand {
    Moderators(ModeratorListQuery),
    Moderator(Uuid),
    SetModerator(Uuid, ModeratorGrant),
    ModerationList(Option<Uuid>, ModerationQuery),
    ModerationView(Option<Uuid>, Uuid, ModerationView),
}
