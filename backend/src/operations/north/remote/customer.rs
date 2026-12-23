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
        a.operations
            .execute(&actor, None, Command::Customer)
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
        a.operations
            .execute(
                &actor,
                None,
                Command::SaveCustomer(input.decode("customer-config")?),
            )
            .await?,
    ))
}

async fn customer_media(
    State(a): State<Application>,
    actor: Actor,
    Path((s, k)): Path<(Uuid, String)>,
) -> Result<Response> {
    binary(
        a.operations
            .download(
                &actor,
                s,
                crate::operations::south::port::MediaRequest::Customer(k),
            )
            .await?,
    )
}
