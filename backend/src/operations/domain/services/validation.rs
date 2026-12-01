use super::*;

pub fn https_url(value: &str) -> Result<()> {
    let parsed =
        url::Url::parse(value).map_err(|_| crate::business::Error::Invalid("链接无效".into()))?;
    require(
        value.len() <= 2048
            && parsed.scheme() == "https"
            && parsed.username().is_empty()
            && parsed.password().is_none()
            && parsed.fragment().is_none()
            && parsed.port().is_none(),
        "仅支持无凭据的 HTTPS 链接",
    )?;
    let host = parsed.host_str().unwrap_or("");
    require(
        host.contains('.')
            && host != "localhost"
            && !host.ends_with(".localhost")
            && !host.ends_with(".local")
            && host.parse::<std::net::IpAddr>().is_err(),
        "须配置经过核验的业务域名",
    )
}
pub(super) fn timestamp(value: DateTime<Utc>) -> Result<()> {
    let seconds = (Utc::now() - value).num_seconds();
    require((-60..=7 * 86400).contains(&seconds), "事件时间超出接收窗口")
}
pub fn decode<T: serde::de::DeserializeOwned>(value: &serde_json::Value) -> Result<T> {
    serde_json::from_value(value.clone())
        .map_err(|_| crate::business::Error::Invalid("配置字段或类型无效".into()))
}
