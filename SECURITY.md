# Security Policy

CueTrace is a fork of [NexQ](https://github.com/naxhq/NexQ) and is not maintained by the NexQ project. Like NexQ, it handles sensitive material: live meeting audio, transcripts, personal documents and API keys. We take security reports seriously and appreciate responsible disclosure.

## Supported versions

CueTrace has no published release yet and does not update itself. Security fixes go to the `main` branch of this repository.

## Reporting a vulnerability

**Please do not report security vulnerabilities through public issues, discussions or pull requests.**

Report privately through GitHub Security Advisories:

1. Go to the [Security tab](https://github.com/rocker027/CueTrace/security) of this repository.
2. Click **Report a vulnerability** ([direct link](https://github.com/rocker027/CueTrace/security/advisories/new)).
3. Fill in the form.

If the problem is in code CueTrace shares with NexQ, please also tell NexQ through [its own security policy](https://github.com/naxhq/NexQ/security/policy).

Please include:

- The CueTrace version or commit and OS (Windows, macOS or Linux, with version)
- A description of the issue and its impact
- Steps to reproduce or a proof of concept
- Any suggested fix or mitigation

If you cannot use GitHub Security Advisories, open a public issue that says only that you would like a private contact, with no technical details, and a maintainer will reach out.

## What to expect

The report stays private while it is looked at and fixed. A disclosure date is agreed with you, and you are credited in the advisory unless you prefer to stay anonymous. CueTrace has no fixed response times; please allow some flexibility.

## Scope

CueTrace is a local desktop application. In scope:

- **Credential storage:** API keys and tokens leaking out of the OS credential store (Windows Credential Manager, macOS Keychain, Linux Secret Service), into logs, the SQLite database, settings files, crash output or the AI Call Log.
- **Claude CLI integration:** the Claude (subscription) provider runs the locally installed `claude` CLI as a child process with tools disabled. Issues such as executing unintended commands, enabling tools, prompt injection that escapes the intended sandbox, or leaking the user's Claude session are in scope.
- **Updater:** CueTrace has no update feed and trusts no update key (`plugins.updater.pubkey` is empty). Anything that makes it install an update, or trust upstream NexQ's key, is in scope.
- **Data exposure:** transcripts, recordings, documents or meeting data being sent somewhere the user did not configure, or readable by other local users.
- **Stealth Mode:** the overlay appearing in screen captures while "Hide from screen share" reports it as hidden, where the OS API is expected to apply.
- **IPC and webview:** abusing Tauri commands, the asset protocol, or rendered Markdown and model output to read files or execute code.
- **Local privilege escalation** through the installer or the app.

Out of scope:

- Vulnerabilities in third-party services you connect (OpenAI, Deepgram, Anthropic and others); please report those to the vendor.
- Data a user deliberately sends to a cloud provider they configured.
- Attacks that require an already-compromised machine or administrator access.
- The absence of Windows code signing or macOS notarization (a known limitation, documented in the README).
- Social engineering and denial of service against GitHub infrastructure.

## Security model, in short

- API keys are stored in the OS credential store, not in plain-text files.
- CueTrace does not download updates: it has no release feed and no update key of its own yet.
- CueTrace has no telemetry. Network traffic goes to the providers you configure, to the hosts a local model is downloaded from when you ask for one (such as Hugging Face and GitHub), and to `api.github.com` when you test a proxy.
- The webview runs without a Content Security Policy by design (local-only app), so any path that renders untrusted content as HTML is security-relevant.

## Verify a download

CueTrace has no signed release yet. The minisign key and `.sig` files on NexQ's releases page are upstream NexQ's: they verify NexQ's installers, not CueTrace builds. When CueTrace publishes releases, this section will name its own key.
