# YardDog Screenshots

[← Back to README](../README.md)

<a id="release-board"></a>
## Release Board and Pipeline Rollout Matrix

At-a-glance rollout matrix across multi-stage and single-stage projects with inline inventory chips, a single-line system readiness bar, triage filter tabs, instant search, one-click `Deploy` / `Promote` / `Redeploy` actions, and external package registry deep links (`↗`).

<img src="./images/release-board-matrix.png" alt="YardDog — Release board and pipeline rollout matrix" width="100%">

---

<a id="deployment-execution"></a>
## Deployment Execution and Secret-Masked Command Diagnostics

Full step execution audit showing the remote SSH destination, isolated working directory, copyable shell invocation, sorted environment variable table (with secrets masked as `***`), uploaded script preview, and live `stdout` stream.

<img src="./images/deployment-step-diagnostics.png" alt="YardDog — Deployment step execution details with diagnostic tabs and stdout" width="100%">

---

<a id="release-snapshot"></a>
## Immutable Release Snapshot and Digest-Pinned Packages

Release progression across ordered pipeline stage gates alongside SHA-256 digest-pinned container packages, deployment history, and the content-addressed snapshot of the project's configuration and scripts.

<img src="./images/release-snapshot-pipeline.png" alt="YardDog — Release detail view with stage progression and pinned OCI digest" width="100%">

---

<a id="ai-mcp-tools"></a>
## Built-In Agent Skills Discovery and Streamable HTTP MCP Server

Self-served Agent Skills Discovery `0.2.0` manifest (`/.well-known/agent-skills/index.json` for `npx skills add`) and copy-ready configuration for YardDog's permission-scoped Streamable HTTP `/mcp` endpoint.

<img src="./images/agent-skills-mcp.png" alt="YardDog — LLM tools page with Agent Skills discovery and MCP configuration" width="100%">
