use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new().route("/api/v1/schools/{school}/operations-display", get(display))
}

async fn display(
    State(a): State<Application>,
    actor: Actor,
    Path(s): Path<Uuid>,
) -> Result<ApiResponse> {
    Ok(resource(
        "operations-display",
        a.operations
            .execute(&actor, Some(s), Command::Display)
            .await?,
    ))
}
