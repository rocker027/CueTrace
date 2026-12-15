//! Whether a model runs on this machine, for features that must never send text
//! anywhere else (the Q&A radar). Stricter than `gate::local_server_id`, which
//! only has to tell servers apart.

use crate::llm::ProviderType;

/// True when `base` points at this machine: a loopback or unspecified IP, or the
/// name `localhost`. Other names (`127.example.com`, `x.localhost`) may resolve anywhere.
pub fn is_loopback_base(base: &str) -> bool {
    let Ok(url) = url::Url::parse(base.trim()) else { return false };
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback() || ip.is_unspecified(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unspecified(),
        Some(url::Host::Domain(name)) => name.eq_ignore_ascii_case("localhost"),
        None => false,
    }
}

/// Ollama's cloud models ("gpt-oss:120b-cloud", "qwen3:cloud") are served by a
/// local Ollama but run on ollama.com, so the text leaves the machine.
pub fn is_remote_model(model: &str) -> bool {
    let model = model.trim().to_ascii_lowercase();
    let tag = model.rsplit(':').next().unwrap_or_default();
    tag == "cloud" || tag.ends_with("-cloud") || model.ends_with("-cloud")
}

/// Ollama, LM Studio or a custom endpoint on this machine, with a model that runs here.
pub fn runs_on_device(provider: &ProviderType, base_url: Option<&str>, model: &str) -> bool {
    if !matches!(provider, ProviderType::Ollama | ProviderType::LmStudio | ProviderType::Custom) {
        return false;
    }
    let base = base_url.filter(|b| !b.trim().is_empty()).unwrap_or_else(|| provider.default_base_url());
    is_loopback_base(base) && !is_remote_model(model)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_machine_counts() {
        for ok in ["http://localhost:11434", "http://127.0.0.1:1234/v1", "http://[::1]:8080", "http://0.0.0.0:11434", "http://LOCALHOST"] {
            assert!(is_loopback_base(ok), "{ok}");
        }
        for no in ["http://127.example.com", "http://x.localhost:80", "http://192.168.1.5:11434", "https://api.example.com", "", "localhost:11434"] {
            assert!(!is_loopback_base(no), "{no}");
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
    fn providers_that_may_answer() {
        assert!(runs_on_device(&ProviderType::Ollama, None, "gemma3:12b"));
        assert!(runs_on_device(&ProviderType::LmStudio, Some(""), "qwen3-8b"));
        assert!(runs_on_device(&ProviderType::Custom, Some("http://127.0.0.1:8080/v1"), "local"));
        assert!(!runs_on_device(&ProviderType::Ollama, None, "gpt-oss:120b-cloud"));
        assert!(!runs_on_device(&ProviderType::Ollama, Some("http://10.0.0.2:11434"), "gemma3:12b"));
        assert!(!runs_on_device(&ProviderType::Custom, Some("https://api.example.com/v1"), "m"));
        assert!(!runs_on_device(&ProviderType::Openai, None, "gpt-4o"));
    }
}
