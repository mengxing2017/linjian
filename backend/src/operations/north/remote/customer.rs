use super::*;

pub(super) fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v1/platform/customer-config",
            get(customer).patch(save_customer),
        )
        .route(
            "/api/v1/schools/{school}/customer-images/{kind}",
            get(customer_media),
        )
}

async fn customer(State(a): State<Application>, actor: Actor) -> Result<ApiResponse> {
    Ok(resource(
        "customer-config",
        a.operation_customer_contact
            .execute(
                &actor,
                None,
                crate::operations::domain::CustomerCommand::Read,
            )
            .await?,
    ))
}

async fn save_customer(
    State(a): State<Application>,
    actor: Actor,
    input: Input,
) -> Result<ApiResponse> {
    Ok(resource(
        "customer-config",
        a.operation_customer_contact
            .execute(
                &actor,
                None,
                crate::operations::domain::CustomerCommand::Save(input.decode("customer-config")?),
            )
            .await?,
    ))
}

async fn customer_media(
    State(a): State<Application>,
    actor: Actor,
    Path((s, k)): Path<(Uuid, String)>,
) -> Result<Response> {
    binary(a.operation_customer_contact.image(&actor, s, k).await?)
}
