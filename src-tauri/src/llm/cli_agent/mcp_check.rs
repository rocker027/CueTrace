//! List the tools of one server selected by the user, without a model or CLI.

use super::mcp_diagnose::diagnose_start;
use super::mcp_handshake;
use crate::sources::config::McpServer;
use crate::user_error::UserError;

/// A first `npx` or `uvx` run may download the server before it can answer.
pub const CHECK_MCP_TIMEOUT_MS: u32 = 60_000;

/// Why a Check did not give a tool list: the reason, and what starting the server alone found.
#[derive(Debug, Clone, PartialEq)]
pub struct CheckFailure {
    pub error: UserError,
    pub cause: Option<UserError>,
}

impl CheckFailure {
    /// The English text: the reason, then the cause.
    pub fn message(&self) -> String {
        match &self.cause {
            Some(cause) => format!("{} {}", self.error.message, cause.message),
            None => self.error.message.clone(),
        }
    }
}

impl From<UserError> for CheckFailure {
    fn from(error: UserError) -> Self {
        Self { error, cause: None }
    }
}

impl std::fmt::Display for CheckFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message())
    }
}

/// Use the native MCP client so stdio runs with the server's restricted
/// environment and HTTP follows the same origin policy on every installation.
#[allow(clippy::result_large_err)]
pub async fn list_server_tools_with_hints(
    server: &McpServer,
    secret: &(dyn Fn(&str) -> Option<String> + Sync),
) -> Result<mcp_handshake::Listed, CheckFailure> {
    match mcp_handshake::list_tools_with_hints(server, secret).await {
        Ok(listed) => Ok(listed),
        Err(error) if error.is("mcpCheck.secretMissing")
            || error.is("mcpCheck.headerMissing")
            || error.is("sources.formBadUrl") => Err(error.into()),
        Err(error) => Err(CheckFailure { error, cause: diagnose_start(server, secret).await }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn check_validates_the_endpoint_before_loading_any_header_secret() {
        use crate::sources::config::McpTransport;
        let server = McpServer {
            transport: McpTransport::Http {
                url: "http://mcp.example.invalid/".into(),
                header_names: vec!["Authorization".into()],
            },
            ..Default::default()
        };
        let error = list_server_tools_with_hints(&server, &|_| panic!("an invalid endpoint must not read a secret"))
            .await
            .unwrap_err();
        assert!(error.error.is("sources.formBadUrl"));
        assert!(error.cause.is_none());
    }

    /// A stdio MCP server (a Node script that serves
    /// `get_note` and `delete_note`). Run by hand:
    /// `NEXQ_TEST_MCP_SERVER_JS=<path> cargo test --lib -- --ignored native_check_lists`.
    #[tokio::test]
    #[ignore = "needs node and NEXQ_TEST_MCP_SERVER_JS"]
    async fn native_check_lists_the_tools_of_a_stdio_server() {
        use crate::sources::config::{McpTransport, EnvVar};
        let script = std::env::var("NEXQ_TEST_MCP_SERVER_JS").expect("NEXQ_TEST_MCP_SERVER_JS");
        let server = McpServer {
            key: "my-server".into(),
            label: "My Server".into(),
            transport: McpTransport::Stdio { command: "node".into(), args: vec![script] },
            env: vec![EnvVar { name: "API_KEY".into(), value: None, secret: true }],
            ..Default::default()
        };
        let secret = |id: &str| (id == "mcp:my-server:API_KEY").then(|| "s3cret".to_string());
        let started = std::time::Instant::now();
        let (tools, _) = list_server_tools_with_hints(&server, &secret).await.unwrap();
        eprintln!("tools after {:?}: {tools:?}", started.elapsed());
        assert!(tools.contains(&"mcp__my-server__get_note".to_string()), "{tools:?}");

        let broken = McpServer {
            transport: McpTransport::Stdio { command: "no-such-command-xyz".into(), args: vec![] },
            ..server
        };
        let err = list_server_tools_with_hints(&broken, &secret).await.unwrap_err();
        assert!(err.cause.is_some_and(|cause| cause.is("mcpCheck.causeStartFailed")));
    }
}
