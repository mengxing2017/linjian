use super::*;

pub(super) fn uuid(value: &Value, key: &str) -> Result<Uuid> {
    value[key]
        .as_str()
        .and_then(|value| value.parse().ok())
        .ok_or(Error::NotFound)
}
pub(super) fn cursor(value: &str, id: Uuid, actor: Uuid, scope: &str) -> String {
    URL_SAFE_NO_PAD.encode(serde_json::to_vec(&(value, id, actor, scope)).unwrap())
}
pub(super) fn decode_cursor(
    query: &Query,
    actor: Uuid,
    scope: &str,
) -> Result<Option<(String, Uuid)>> {
    query.validate()?;
    query
        .cursor
        .as_ref()
        .map(|value| {
            let invalid = || Error::Invalid("分页游标无效或已失效".into());
            require(value.len() < 2048, "分页游标过长")?;
            let bytes = URL_SAFE_NO_PAD.decode(value).map_err(|_| invalid())?;
            let (key, id, owner, saved): (String, Uuid, Uuid, String) =
                serde_json::from_slice(&bytes).map_err(|_| invalid())?;
            require(owner == actor && saved == scope, "分页游标不属于当前作用域")?;
            Ok((key, id))
        })
        .transpose()
}
