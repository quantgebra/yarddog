# YardDog Screenshots

[← Back to README](../README.md)

<a id="release-board"></a>
## Release Board and Pipeline Rollout Matrix

Single-screen operational rollout matrix across multi-stage and single-stage projects with a live system readiness strip, triage filter tabs, instant search, one-click `Deploy` / `Promote` / `Redeploy` actions, external package registry deep links (`↗`), and recent deployment history.

<img src="./images/board-overview.png" alt="YardDog — Release board and pipeline rollout matrix" width="100%">

---

<a id="deployment-execution"></a>
## Deployment Execution and Secret-Masked Step Diagnostics

Output-first step diagnostics combining live remote SSH `stdout` (Step 1) with an on-demand `Command & environment` tab (Step 2) recording the SSH target, isolated working directory, copyable shell invocation, and sorted environment variable table with secrets scrubbed as `***`.

<img src="./images/deployment-diagnostics.png" alt="YardDog — Deployment step execution details with live output and masked command environment" width="100%">

---

<a id="release-snapshot"></a>
## Immutable Release Snapshot and Stage Promotion Gates

Ordered stage progression track (`staging` &rarr; `production`), next-stage promotion callout, SHA-256 digest-pinned container packages, deployment history, and content-addressed snapshot of the project's configuration and scripts.

<img src="./images/release-progression.png" alt="YardDog — Release detail view with stage progression and pinned OCI digest" width="100%">

---

<a id="pipelines-dag"></a>
## Declarative Pipeline Stage DAGs

Server-rendered SVG directed acyclic graphs visualizing single-stage, linear multi-stage (`staging` &rarr; `production`), and branching regional canary (`staging` &rarr; `canary-east` / `canary-west` &rarr; `production`) promotion topologies.

<img src="./images/pipelines-dag.png" alt="YardDog — Server-rendered SVG pipeline promotion DAGs" width="100%">

---

<a id="ssh-trust"></a>
## Managed SSH Keys and Explicit Host Fingerprint Trust

Browser-managed Ed25519 SSH keys and explicit `known_hosts` host-key fingerprint verification across every configured SSH target without requiring shell access inside the YardDog container.

<img src="./images/ssh-host-trust.png" alt="YardDog — Managed SSH keys and verified known_hosts fingerprints" width="100%">

---

<a id="rbac-roles"></a>
## Scoped RBAC Roles and OIDC Group Mappings

Unified authorization workbench combining custom roles, auto-maintained per-project/per-environment/per-repository roles, fine-grained `view` / `deploy` / `deploy-to` grant rules, and OIDC identity provider group mappings.

<img src="./images/rbac-oidc-roles.png" alt="YardDog — RBAC roles, scoped permission rules, and OIDC group mappings" width="100%">

---

<a id="ai-mcp-tools"></a>
## Built-In Agent Skills Discovery and Streamable HTTP MCP Server

Version-matched Agent Skills Discovery `0.2.0` manifest (`/.well-known/agent-skills/index.json` for `npx skills add`) and copy-ready setup snippets for YardDog's permission-scoped Streamable HTTP `/mcp` server.

<img src="./images/llm-skills-mcp.png" alt="YardDog — LLM tools page with Agent Skills discovery and MCP configuration" width="100%">
