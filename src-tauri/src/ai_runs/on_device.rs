//! Radar only sends prompts to an Ollama model verified on this machine.
//! The local process is trusted. This app controls its own connection and
//! rejects Ollama's declared remote models before sending meeting content.

use std::time::Duration;

use crate::llm::ProviderType;
use url::{Host, Url};

fn loopback_url(base: &str) -> Option<Url> {
    let url = Url::parse(base.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let loopback = match url.host()? {
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
        Host::Domain(name) => name.eq_ignore_ascii_case("localhost"),
    };
    loopback.then_some(url)
}

fn is_remote_model(model: &str) -> bool {
    let model = model.trim().to_ascii_lowercase();
    let tag = model.rsplit(':').next().unwrap_or_default();
    tag == "cloud" || tag.ends_with("-cloud") || model.ends_with("-cloud")
}

/// Captures the checked address and model for a single run. In particular,
/// a settings change must not change where an admitted run sends its prompt.
pub struct Target {
    base: Url,
    model: String,
}

impl Target {
    pub(super) fn new(provider: &ProviderType, base_url: Option<&str>, model: &str) -> Option<Self> {
        // Other local gateways can transparently serve remote models and do
        // not expose Ollama's locality check. Use document quotes in that case.
        if !matches!(provider, ProviderType::Ollama) || model.trim().is_empty() || is_remote_model(model) {
            return None;
        }
        let base = base_url.filter(|b| !b.trim().is_empty()).unwrap_or_else(|| provider.default_base_url());
        Some(Self { base: loopback_url(base)?, model: model.trim().to_string() })
    }

    pub(super) fn base(&self) -> &str {
        self.base.as_str().trim_end_matches('/')
    }

    pub(super) fn model(&self) -> &str {
        &self.model
    }

    pub(super) fn client() -> Result<reqwest::Client, reqwest::Error> {
        // Never ask DNS for localhost, even when OS resolver settings differ.
        // These zero ports are overridden by the validated request URL.
        let localhost = [
            std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
            std::net::SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, 0)),
        ];
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs("localhost", &localhost)
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(300))
            .build()
    }

    pub(super) async fn local_model_info(&self, client: &reqwest::Client) -> Option<serde_json::Value> {
        let response = client
            .post(format!("{}/api/show", self.base()))
            .json(&serde_json::json!({ "model": self.model() }))
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        let info = response.json().await.ok()?;
        is_local_model_info(&info).then_some(info)
    }
}

fn is_local_model_info(info: &serde_json::Value) -> bool {
    // Ollama advertises both remote values on a server-backed alias. An
    // unknown response (e.g. a gateway without /api/show) must fail closed.
    info.get("model_info")
        .and_then(serde_json::Value::as_object)
        .is_some_and(|fields| !fields.is_empty())
        && ["remote_host", "remote_model"].iter().all(|key| match info.get(key) {
            None => true,
            Some(value) => value.as_str().is_some_and(str::is_empty),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_machine_counts() {
        for ok in [
            "http://localhost:11434", "http://127.0.0.1:1234/v1",
            "http://[::1]:8080", "http://LOCALHOST",
        ] {
            assert!(loopback_url(ok).is_some(), "{ok}");
        }
        for no in [
            "http://0.0.0.0:11434", "http://[::]:11434", "ftp://localhost:21",
            "http://127.example.com", "http://x.localhost:80", "http://192.168.1.5:11434",
            "https://api.example.com", "", "localhost:11434",
            "http://user@127.0.0.1:11434", "http://localhost:11434/?route=example.invalid",
            "http://localhost:11434/#fragment",
        ] {
            assert!(loopback_url(no).is_none(), "{no}");
        }
    }

    #[test]
    fn cloud_models_of_a_local_ollama_do_not_count() {
        for remote in ["gpt-oss:120b-cloud", "qwen3:cloud", "deepseek-v3.1:671b-cloud", "x-cloud"] {
            assert!(is_remote_model(remote), "{remote}");
        }
        for local in ["gemma3:12b", "qwen3:8b", "llama3.1", "cloudy:7b"] {
            assert!(!is_remote_model(local), "{local}");
        }
    }

    #[test]
    fn only_a_native_ollama_model_may_answer() {
        let default = Target::new(&ProviderType::Ollama, None, "gemma3:12b").unwrap();
        assert_eq!(default.base(), "http://localhost:11434");
        assert_eq!(default.model(), "gemma3:12b");
        assert!(Target::new(&ProviderType::Ollama, Some("http://[::1]:11434/"), "gemma3:12b").is_some());
        assert!(Target::new(&ProviderType::Ollama, None, "gpt-oss:120b-cloud").is_none());
        assert!(Target::new(&ProviderType::Ollama, Some("http://10.0.0.2:11434"), "gemma3:12b").is_none());
        assert!(Target::new(&ProviderType::LmStudio, None, "qwen3-8b").is_none());
        assert!(Target::new(&ProviderType::Custom, Some("http://127.0.0.1:8080/v1"), "local").is_none());
        assert!(Target::new(&ProviderType::Openai, None, "gpt-4o").is_none());
    }

    #[tokio::test]
    async fn radar_client_returns_redirects_without_following_them() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 1024];
            assert!(socket.read(&mut request).await.unwrap() > 0);
            socket.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: /health\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        });

        let response = Target::client().unwrap().get(format!("http://localhost:{port}/status"))
            .timeout(Duration::from_secs(2)).send().await.unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::TEMPORARY_REDIRECT);
        server.await.unwrap();
    }

    #[test]
    fn model_metadata_must_confirm_a_local_artifact() {
        use serde_json::json;

        assert!(is_local_model_info(&json!({"model_info":{"general.architecture":"gemma3"}})));
        for metadata in [
            json!({}),
            json!({"model_info":{}}),
            json!({"model_info":{"general.architecture":"gemma3"},"remote_host":"example.invalid"}),
            json!({"model_info":{"general.architecture":"gemma3"},"remote_model":"model"}),
            json!({"model_info":{"general.architecture":"gemma3"},"remote_host":true}),
        ] {
            assert!(!is_local_model_info(&metadata));
        }
    }
}
