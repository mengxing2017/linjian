use super::*;
use crate::operations::{domain::home_popups::Command as Popup, south::port::MediaRequest};
use chrono::{DateTime, Utc};
use serde_json::Value;

const TYPE: &str = "home-popups";

async fn call(
    app: Application,
    actor: Actor,
    scope: Option<Uuid>,
    command: Popup,
) -> Result<Value> {
    app.operations
        .execute(&actor, scope, Command::HomePopups(command))
        .await
}

async fn list(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    Params(query): Params<Query>,
) -> Result<ApiResponse> {
    let page = query.page();
    let rows = call(app, actor, scope(&keys)?, Popup::List(query)).await?;
    Ok(collection(
        TYPE,
        serde_json::from_value(rows).map_err(|_| Error::Unavailable)?,
        &page,
    ))
}

async fn one(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
) -> Result<ApiResponse> {
    Ok(resource(
        TYPE,
        call(app, actor, scope(&keys)?, Popup::Get(key(&keys, "id")?)).await?,
    ))
}

async fn statistics(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
) -> Result<ApiResponse> {
    Ok(resource(
        "home-popup-statistics",
        call(
            app,
            actor,
            scope(&keys)?,
            Popup::Statistics(key(&keys, "id")?),
        )
        .await?,
    ))
}

async fn draft(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    let id = keys
        .contains_key("id")
        .then(|| key(&keys, "id"))
        .transpose()?;
    Ok(resource(
        TYPE,
        call(
            app,
            actor,
            scope(&keys)?,
            Popup::Draft(id, input.decode(TYPE)?),
        )
        .await?,
    ))
}

async fn publish(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        TYPE,
        call(
            app,
            actor,
            scope(&keys)?,
            Popup::Publish(key(&keys, "id")?, input.decode(TYPE)?),
        )
        .await?,
    ))
}

async fn visibility(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        TYPE,
        call(
            app,
            actor,
            scope(&keys)?,
            Popup::Visibility(key(&keys, "id")?, input.decode(TYPE)?),
        )
        .await?,
    ))
}

async fn remove(
    State(app): State<Application>,
    actor: Actor,
    Path(keys): Keys,
    input: Input,
) -> Result<ApiResponse> {
    let revision: Revision = input.decode(TYPE)?;
    call(
        app,
        actor,
        scope(&keys)?,
        Popup::Delete(key(&keys, "id")?, revision.revision),
    )
    .await?;
    Ok(completed())
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct At {
    at: DateTime<Utc>,
}

async fn preview(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    Params(at): Params<At>,
) -> Result<ApiResponse> {
    Ok(resource(
        "home-popup-previews",
        call(app, actor, Some(school), Popup::Preview(at.at)).await?,
    ))
}

async fn event(
    State(app): State<Application>,
    actor: Actor,
    Path(school): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        "home-popup-events",
        call(
            app,
            actor,
            Some(school),
            Popup::Event(input.decode("home-popup-events")?),
        )
        .await?,
    ))
}

async fn image(
    State(app): State<Application>,
    actor: Actor,
    Path((school, id)): Path<(Uuid, Uuid)>,
    Params(revision): Params<Revision>,
) -> Result<Response> {
    binary(
        app.operations
            .download(
                &actor,
                school,
                MediaRequest::HomePopup {
                    id,
                    revision: revision.revision,
                },
            )
            .await?,
    )
}

pub fn router() -> Router<Application> {
    let mut router = Router::new();
    for root in ["/api/v1/platform", "/api/v1/schools/{school}"] {
        router = router
            .route(&format!("{root}/home-popups"), get(list).post(draft))
            .route(
                &format!("{root}/home-popups/{{id}}"),
                get(one).patch(draft).delete(remove),
            )
            .route(&format!("{root}/home-popups/{{id}}/publish"), post(publish))
            .route(
                &format!("{root}/home-popups/{{id}}/statistics"),
                get(statistics),
            )
            .route(
                &format!("{root}/home-popups/{{id}}/visibility"),
                post(visibility),
            );
    }
    router
        .route("/api/v1/schools/{school}/home-popup-preview", get(preview))
        .route("/api/v1/schools/{school}/home-popup-events", post(event))
        .route(
            "/api/v1/schools/{school}/home-popup-images/{id}",
            get(image),
        )
}
