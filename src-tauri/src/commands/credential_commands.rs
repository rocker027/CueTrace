use sha2::{Digest, Sha256};
use std::fmt::Write;
use tauri::{command, State};
use url::Url;

use crate::state::AppState;
use crate::user_error::UserError;

/// Only these settings are part of the WebView IPC contract. Regions and the
/// Whisper endpoint/model are configuration. Secret values are write-only.
fn readable_setting(name: &str) -> bool {
    matches!(
        name,
        "azure_speech_region"
            | "azure_mai_streaming_region"
            | "translation_microsoft_region"
            | "whisper_api_base_url"
            | "whisper_api_model"
    )
}

fn provider_secret(name: &str) -> bool {
    matches!(
        name,
        "openai"
            | "anthropic"
            | "groq"
            | "gemini"
            | "openrouter"
            | "deepgram"
            | "azure_speech"
            | "azure_mai_streaming"
            | "groq_whisper"
            | "cartesia"
            | "whisper_api"
            | "translation_microsoft"
            | "translation_google"
            | "translation_deepl"
    )
}

pub(crate) fn endpoint_url(raw: &str) -> Result<Url, UserError> {
    let url = Url::parse(raw.trim()).map_err(|_| UserError::new("credentials.invalidEndpoint"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(UserError::new("credentials.invalidEndpoint"));
    }
    Ok(url)
}

/// Custom secrets belong to the full, parsed endpoint, including its scheme,
/// port and base path. Legacy unbound keys are intentionally never used.
pub(crate) fn endpoint_slot(provider: &str, endpoint: &str) -> Result<String, UserError> {
    let url = endpoint_url(endpoint)?;
    let secure = match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        Some(url::Host::Domain(name)) => name == "localhost",
        None => false,
    } || url.scheme() == "https";
    if !secure {
        return Err(UserError::new("credentials.insecureEndpoint"));
    }
    let digest = Sha256::digest(url.as_str().trim_end_matches('/').as_bytes());
    let mut slot = format!("{provider}:");
    for byte in digest {
        write!(slot, "{byte:02x}").expect("writing to a String cannot fail");
    }
    Ok(slot)
}

fn writable_slot(provider: &str, endpoint: Option<&str>) -> Result<String, UserError> {
    match provider {
        "custom" => endpoint_slot(provider, endpoint.ok_or_else(|| UserError::new("credentials.invalidEndpoint"))?),
        "whisper_api_custom_key" => crate::stt::whisper_api::custom_key_slot(endpoint.ok_or_else(|| UserError::new("credentials.invalidEndpoint"))?),
        name if endpoint.is_none() && (readable_setting(name) || provider_secret(name)) => Ok(name.to_owned()),
        _ => Err(UserError::new("credentials.managedByCueTrace")),
    }
}

#[command]
pub async fn store_api_key(
    provider: String,
    key: String,
    endpoint: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), UserError> {
    let slot = writable_slot(&provider, endpoint.as_deref())?;
    if slot == crate::stt::whisper_api::BASE_URL_CREDENTIAL_KEY {
        crate::stt::whisper_api::normalize_base_url(&key)?;
    }
    if slot == "azure_speech_region" && !crate::stt::azure_speech::valid_region(key.trim()) {
        return Err(UserError::new("stt.regionMissing").with("provider", "Azure Speech"));
    }
    let cred = state.credentials.as_ref().ok_or_else(UserError::not_ready)?
        .lock().map_err(|_| UserError::busy())?;
    cred.store_key(&slot, &key).map_err(|e| crate::credentials::coded(e, |e| UserError::because("credentials.writeFailed", e)))
}

#[command]
pub async fn get_api_key(
    provider: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, UserError> {
    if !readable_setting(&provider) {
        return Ok(None);
    }
    let cred = state.credentials.as_ref().ok_or_else(UserError::not_ready)?
        .lock().map_err(|_| UserError::busy())?;
    let value = cred.get_key(&provider)
        .map_err(|e| crate::credentials::coded(e, |e| UserError::because("credentials.readFailed", e)))?;
    if provider == crate::stt::whisper_api::BASE_URL_CREDENTIAL_KEY {
        return Ok(value.filter(|url| crate::stt::whisper_api::normalize_base_url(url).is_ok()));
    }
    Ok(value)
}

#[command]
pub async fn delete_api_key(
    provider: String,
    endpoint: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), UserError> {
    let slot = writable_slot(&provider, endpoint.as_deref())?;
    let cred = state.credentials.as_ref().ok_or_else(UserError::not_ready)?
        .lock().map_err(|_| UserError::busy())?;
    cred.delete_key(&slot).map_err(|e| crate::credentials::coded(e, |e| UserError::because("credentials.deleteFailed", e)))
}

#[command]
pub async fn has_api_key(
    provider: String,
    endpoint: Option<String>,
    state: State<'_, AppState>,
) -> Result<bool, UserError> {
    let slot = writable_slot(&provider, endpoint.as_deref())?;
    let cred = state.credentials.as_ref().ok_or_else(UserError::not_ready)?
        .lock().map_err(|_| UserError::busy())?;
    cred.has_key(&slot).map_err(|e| crate::credentials::coded(e, |e| UserError::because("credentials.readFailed", e)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_webview_can_read_region_and_endpoint_settings_but_cannot_read_keys() {
        assert!(readable_setting("azure_mai_streaming_region"));
        assert!(readable_setting("whisper_api_base_url"));
        for name in ["openai", "custom", "whisper_api_custom_key", "calendar_feed_0", "mcp:demo:header:token"] {
            assert!(!readable_setting(name));
        }
    }

    #[test]
    fn the_webview_cannot_manage_arbitrary_or_mcp_credentials() {
        assert!(writable_slot("openai", None).is_ok());
        for name in ["custom:private", "calendar_feed_0", "mcp:demo:header:token", "network_proxy", "unknown"] {
            assert!(writable_slot(name, None).is_err());
        }
    }

    #[test]
    fn endpoint_credentials_do_not_follow_a_change_of_server_port_or_path() {
        let original = endpoint_slot("custom", "https://example.invalid/service").unwrap();
        assert_eq!(original, endpoint_slot("custom", "https://EXAMPLE.invalid:443/service/").unwrap());
        for endpoint in ["https://other.invalid/service", "https://example.invalid:8443/service", "https://example.invalid/other"] {
            assert_ne!(original, endpoint_slot("custom", endpoint).unwrap());
        }
        assert!(endpoint_slot("custom", "http://example.invalid/service").is_err());
        assert!(endpoint_slot("custom", "https://user@example.invalid/service").is_err());
        assert!(endpoint_slot("custom", "http://127.0.0.1:8080/v1").is_ok());
    }
}
