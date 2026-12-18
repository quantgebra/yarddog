# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues or pull requests.

Instead, report suspected vulnerabilities privately using
[GitHub Private Vulnerability Reporting](https://github.com/quantgebra/yarddog/security/advisories/new) on the
`quantgebra/yarddog` repository.

When reporting an issue, please include:

- The affected package(s) or container image version (`@quantgebra/yarddog-*` or `ghcr.io/quantgebra/yarddog-server`)
- A clear description of the vulnerability and its potential impact (authentication/RBAC bypass, secret exposure,
  command injection, SSRF, path traversal, etc.)
- Minimal reproduction steps or a proof-of-concept configuration/request

We will acknowledge receipt promptly, investigate the report, and coordinate a fix and release advisory before public
disclosure.

## Deployment Hardening Notes

When operating `yarddog-server` in production:

- Terminate TLS (`https://`) at a trusted reverse proxy and configure `YARDDOG_TRUST_PROXY` appropriately when running
  behind one.
- Keep `/data` (`YARDDOG_DATA`) on restricted storage (`0750`, uid/gid `10001` in Docker) — it holds the database,
  stored credentials, and generated SSH private keys.
- Use dedicated service accounts with minimal scoped roles (`project:<name>`, `environment:<name>`,
  `repository:<name>`) or per-repository `whsec_…` webhook secrets for CI automation rather than `administrators` API
  keys.
