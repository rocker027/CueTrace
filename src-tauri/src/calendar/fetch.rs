//! Downloads a calendar file, asking the server for it only when it changed.
//!
//! The link is a secret: it appears in no log line and no error text that leaves
//! this module.

use std::sync::OnceLock;
use std::time::Duration;

use url::Url;

/// The largest calendar file read.
pub const MAX_BYTES: usize = 15 * 1024 * 1024;

/// The longest link the credential store takes.
pub const MAX_URL_CHARS: usize = 2000;

/// What the server said last time, sent back so an unchanged calendar costs no download.
#[derive(Debug, Clone, Default)]
pub struct Validators {
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

#[derive(Debug)]
pub enum Fetched {
    NotModified,
    Body { text: String, validators: Validators },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FetchError {
    /// No answer: offline, timed out, a proxy or server problem.
    Unreachable,
    /// The server says the link is wrong or revoked (401, 403, 404, 410).
    Gone,
    TooLarge,
}

impl FetchError {
    /// What the settings page says.
    pub fn message(&self) -> &'static str {
        match self {
            FetchError::Unreachable => "Couldn't reach the calendar",
            FetchError::Gone => "The calendar link no longer works. Paste a new one",
            FetchError::TooLarge => "The calendar file is too large",
        }
    }
}

fn redirect_allowed(previous: &[Url], target: &Url) -> bool {
    previous.len() <= 5
        && target.scheme() == "https"
        && previous.first().is_some_and(|start| start.origin() == target.origin())
        && target.username().is_empty()
        && target.password().is_none()
}

fn client() -> &'static reqwest::Client {
    static SHARED: OnceLock<reqwest::Client> = OnceLock::new();
    SHARED.get_or_init(|| {
        crate::net::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if redirect_allowed(attempt.previous(), attempt.url()) {
                    return attempt.follow();
                }
                attempt.stop()
            }))
            .referer(false)
            .user_agent(crate::app_paths::APP_NAME)
            .build()
            .unwrap_or_else(|_| crate::net::sensitive_client())
    })
}

fn is_disallowed_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_multicast()
                || v4.is_documentation()
                || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
        }
        std::net::IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
                || v6.to_ipv4_mapped().is_some_and(|v4| is_disallowed_ip(std::net::IpAddr::V4(v4)))
        }
    }
}

fn is_disallowed_host(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(v4)) => is_disallowed_ip(std::net::IpAddr::V4(v4)),
        Some(url::Host::Ipv6(v6)) => is_disallowed_ip(std::net::IpAddr::V6(v6)),
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local") || d.ends_with(".internal")
        }
        None => true,
    }
}

/// The link as the app stores it: `webcal://` read as `https://`, and nothing but
/// `https` accepted (a secret link must not travel in the clear). `allow_http`
/// is for tests against a local server.
pub fn normalize_url(raw: &str, allow_http: bool) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Paste the calendar link".to_string());
    }
    if trimmed.chars().count() > MAX_URL_CHARS {
        return Err("That link is too long".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let candidate = if lower.starts_with("webcals://") {
        format!("https://{}", &trimmed["webcals://".len()..])
    } else if lower.starts_with("webcal://") {
        format!("https://{}", &trimmed["webcal://".len()..])
    } else {
        trimmed.to_string()
    };
    let parsed = Url::parse(&candidate).map_err(|_| "That doesn't look like a link".to_string())?;
    match parsed.scheme() {
        "https" => {}
        "http" if allow_http => {}
        "http" => return Err("The link must start with https://".to_string()),
        _ => return Err("That doesn't look like a calendar link".to_string()),
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return Err("That doesn't look like a link".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("The calendar link must not contain a username or password".to_string());
    }
    if !allow_http && is_disallowed_host(&parsed) {
        return Err("Calendar links must point to a public server".to_string());
    }
    Ok(parsed.to_string())
}

/// Host and the end of the link, enough to tell two calendars apart without
/// showing the secret: `calendar.google.com/…a1b2`.
pub fn mask_url(url: &str) -> String {
    let Ok(parsed) = Url::parse(url) else { return "calendar link".to_string() };
    let host = parsed.host_str().unwrap_or("calendar").to_string();
    let path = parsed.path().trim_end_matches('/');
    let path = path.strip_suffix(".ics").unwrap_or(path);
    let path = path.strip_suffix("/basic").or_else(|| path.strip_suffix("/calendar")).unwrap_or(path);
    let tail: Vec<char> = path.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    if tail.len() < 12 {
        return host;
    }
    let end: String = tail[tail.len() - 4..].iter().collect();
    format!("{host}/…{end}")
}

async fn check_public_target(url: &str) -> Result<(), FetchError> {
    let parsed = Url::parse(url).map_err(|_| FetchError::Unreachable)?;
    if is_disallowed_host(&parsed) {
        log::info!("Calendar: refused private host");
        return Err(FetchError::Unreachable);
    }
    if let Some(url::Host::Domain(domain)) = parsed.host() {
        let port = parsed.port_or_known_default().unwrap_or(443);
        if let Ok(addrs) = tokio::net::lookup_host((domain, port)).await {
            if addrs.into_iter().any(|addr| is_disallowed_ip(addr.ip())) {
                log::info!("Calendar: refused private address");
                return Err(FetchError::Unreachable);
            }
        }
    }
    Ok(())
}

/// Downloads `url`. `validators` are what the last download returned.
pub async fn fetch(url: &str, validators: &Validators) -> Result<Fetched, FetchError> {
    fetch_checked(url, validators, false).await
}

pub async fn fetch_checked(url: &str, validators: &Validators, allow_local: bool) -> Result<Fetched, FetchError> {
    if !allow_local {
        check_public_target(url).await?;
    }
    fetch_with(client(), url, validators).await
}

pub async fn fetch_with(client: &reqwest::Client, url: &str, validators: &Validators) -> Result<Fetched, FetchError> {
    let mut request = client.get(url).header(reqwest::header::ACCEPT, "text/calendar, text/plain;q=0.9, */*;q=0.5");
    if let Some(etag) = &validators.etag {
        request = request.header(reqwest::header::IF_NONE_MATCH, etag);
    }
    if let Some(modified) = &validators.last_modified {
        request = request.header(reqwest::header::IF_MODIFIED_SINCE, modified);
    }
    let mut response = request.send().await.map_err(|e| {
        // never the error itself: reqwest prints the link
        log::info!("Calendar: no answer ({})", error_kind(&e));
        FetchError::Unreachable
    })?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_MODIFIED {
        return Ok(Fetched::NotModified);
    }
    if matches!(status.as_u16(), 401 | 403 | 404 | 410) {
        log::info!("Calendar: the server answered {}", status.as_u16());
        return Err(FetchError::Gone);
    }
    if !status.is_success() {
        log::info!("Calendar: the server answered {}", status.as_u16());
        return Err(FetchError::Unreachable);
    }
    if response.content_length().is_some_and(|n| n > MAX_BYTES as u64) {
        return Err(FetchError::TooLarge);
    }
    let header = |name: reqwest::header::HeaderName| response.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let validators = Validators { etag: header(reqwest::header::ETAG), last_modified: header(reqwest::header::LAST_MODIFIED) };
    let mut bytes: Vec<u8> = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if bytes.len() + chunk.len() > MAX_BYTES {
                    return Err(FetchError::TooLarge);
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(e) => {
                log::info!("Calendar: the download stopped ({})", error_kind(&e));
                return Err(FetchError::Unreachable);
            }
        }
    }
    Ok(Fetched::Body { text: String::from_utf8_lossy(&bytes).into_owned(), validators })
}

fn error_kind(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timed out"
    } else if e.is_connect() {
        "could not connect"
    } else if e.is_redirect() {
        "too many redirects"
    } else {
        "failed"
    }
}

#[cfg(test)]
pub(crate) mod test_server {
    //! A calendar server on localhost: one file, an ETag, and a count of the requests.

    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    pub struct Server {
        pub url: String,
        pub requests: Arc<AtomicUsize>,
        pub full_downloads: Arc<AtomicUsize>,
        pub seen: Arc<std::sync::Mutex<Vec<String>>>,
    }

    /// Serves `body` at `/cal.ics` with ETag `"v1"`. `status` overrides the answer when not 200.
    pub async fn serve(body: &'static str, status: u16) -> Server {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(AtomicUsize::new(0));
        let full = Arc::new(AtomicUsize::new(0));
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let (r, f, s) = (requests.clone(), full.clone(), seen.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };
                let (r, f, s) = (r.clone(), f.clone(), s.clone());
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let head = String::from_utf8_lossy(&buf[..n]).to_string();
                    r.fetch_add(1, Ordering::SeqCst);
                    s.lock().unwrap().push(head.clone());
                    let lower = head.to_ascii_lowercase();
                    let response = if status != 200 {
                        format!("HTTP/1.1 {status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    } else if lower.contains("if-none-match: \"v1\"") {
                        "HTTP/1.1 304 Not Modified\r\nETag: \"v1\"\r\nConnection: close\r\n\r\n".to_string()
                    } else {
                        f.fetch_add(1, Ordering::SeqCst);
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/calendar\r\nETag: \"v1\"\r\nLast-Modified: Tue, 01 Dec 2026 08:00:00 GMT\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                    };
                    let _ = socket.write_all(response.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });
        Server { url: format!("http://127.0.0.1:{port}/cal.ics"), requests, full_downloads: full, seen }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn calendar_redirects_stay_on_the_original_https_origin() {
        let start = Url::parse("https://calendar.example.invalid/feed.ics").unwrap();
        let previous = [start.clone()];
        assert!(redirect_allowed(&previous, &start.join("/updated.ics").unwrap()));
        for target in ["http://calendar.example.invalid/feed.ics", "https://other.example.invalid/feed.ics",
            "https://calendar.example.invalid:8443/feed.ics", "https://user@calendar.example.invalid/feed.ics"] {
            assert!(!redirect_allowed(&previous, &Url::parse(target).unwrap()));
        }
        assert!(!redirect_allowed(&vec![start.clone(); 6], &start));
    }

    use super::*;
    use std::sync::atomic::Ordering;

    const ICS: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";

    #[test]
    fn links_are_read_as_https_and_nothing_else() {
        assert_eq!(normalize_url("  https://calendar.google.com/calendar/ical/a/private-x/basic.ics ", false).unwrap(), "https://calendar.google.com/calendar/ical/a/private-x/basic.ics");
        assert!(normalize_url("webcal://outlook.office365.com/owa/calendar/x/y/calendar.ics", false).unwrap().starts_with("https://outlook.office365.com/"));
        assert!(normalize_url("WEBCALS://example.com/a.ics", false).unwrap().starts_with("https://example.com/"));
        assert!(normalize_url("http://example.com/a.ics", false).unwrap_err().contains("https"));
        assert!(normalize_url("http://127.0.0.1:1/a.ics", true).is_ok());
        assert!(normalize_url("", false).is_err());
        assert!(normalize_url("file:///c:/x.ics", false).is_err());
        assert!(normalize_url("javascript:alert(1)", false).is_err());
        assert!(normalize_url("not a link", false).is_err());
        assert!(normalize_url(&format!("https://example.com/{}", "a".repeat(MAX_URL_CHARS)), false).is_err());
        for private_url in [
            "https://127.0.0.1/a.ics",
            "https://localhost/a.ics",
            "https://sub.localhost/a.ics",
            "https://169.254.169.254/a.ics",
            "https://10.0.0.1/a.ics",
            "https://192.168.1.1/a.ics",
            "https://[::1]/a.ics",
        ] {
            assert!(normalize_url(private_url, false).is_err(), "expected rejection for {private_url}");
        }
    }

    #[test]
    fn private_and_loopback_ips_are_disallowed() {
        use std::net::IpAddr;
        for blocked in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
        ] {
            let ip: IpAddr = blocked.parse().unwrap();
            assert!(is_disallowed_ip(ip), "expected {blocked} to be disallowed");
        }
        for public in ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"] {
            let ip: IpAddr = public.parse().unwrap();
            assert!(!is_disallowed_ip(ip), "expected {public} to be allowed");
        }
    }

    #[test]
    fn the_masked_link_shows_the_host_and_four_characters_and_never_the_secret() {
        let url = "https://calendar.google.com/calendar/ical/jane%40example.com/private-0123456789abcdef0123456789abcdef/basic.ics";
        let masked = mask_url(url);
        assert_eq!(masked, "calendar.google.com/…cdef");
        assert!(!masked.contains("private") && !masked.contains("jane"));
        assert_eq!(mask_url("https://example.com/a.ics"), "example.com");
        assert_eq!(mask_url("garbage"), "calendar link");
    }

    #[tokio::test]
    async fn an_unchanged_calendar_answers_304_and_is_not_downloaded_again() {
        let server = test_server::serve(ICS, 200).await;
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let Fetched::Body { text, validators } = fetch_with(&client, &server.url, &Validators::default()).await.unwrap() else { panic!("first fetch is a body") };
        assert_eq!(text, ICS);
        assert_eq!(validators.etag.as_deref(), Some("\"v1\""));
        assert!(validators.last_modified.is_some());

        let again = fetch_with(&client, &server.url, &validators).await.unwrap();
        assert!(matches!(again, Fetched::NotModified));
        assert_eq!(server.requests.load(Ordering::SeqCst), 2);
        assert_eq!(server.full_downloads.load(Ordering::SeqCst), 1, "the second request moved no calendar");
        let second = server.seen.lock().unwrap()[1].to_ascii_lowercase();
        assert!(second.contains("if-none-match: \"v1\"") && second.contains("if-modified-since:"));
    }

    #[tokio::test]
    async fn errors_say_what_to_do_and_never_contain_the_link() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let gone = test_server::serve(ICS, 404).await;
        let err = fetch_with(&client, &gone.url, &Validators::default()).await.unwrap_err();
        assert_eq!(err, FetchError::Gone);
        let unavailable = test_server::serve(ICS, 503).await;
        assert_eq!(fetch_with(&client, &unavailable.url, &Validators::default()).await.unwrap_err(), FetchError::Unreachable);
        // nothing listens here
        let closed = {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            format!("http://127.0.0.1:{}/secret-token-123/basic.ics", l.local_addr().unwrap().port())
        };
        let err = fetch_with(&client, &closed, &Validators::default()).await.unwrap_err();
        assert_eq!(err, FetchError::Unreachable);
        for e in [FetchError::Unreachable, FetchError::Gone, FetchError::TooLarge] {
            assert!(!e.message().contains("secret-token"));
        }
        assert_eq!(FetchError::Unreachable.message(), "Couldn't reach the calendar");
    }
}
