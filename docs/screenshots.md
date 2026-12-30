# YardDog Screenshots

[← Back to README](../README.md)

<a id="release-board"></a>
## Release Board Rollout Overview

Streamlined 4-column status board showing every project's latest release, last successful deployment per environment, and latest deployment activity, with attention-first sorting, triage filter pills (`Behind latest`, `Failed or running`, `Up to date`), and instant search.

<img src="./images/release-board-overview.png" alt="YardDog — Release board rollout status across projects and environments" width="100%">

---

<a id="project-overview"></a>
## Project Deployment State and Release Progression

Per-project operational workspace combining environment deployment state, recent releases with stage-by-stage pipeline progress and one-click `Deploy` actions, latest deployments, and package repository deep links (`↗`).

<img src="./images/project-rollout.png" alt="YardDog — Project overview with per-environment deployment state and release pipeline progress" width="100%">

---

<a id="deployment-execution"></a>
## Deployment Execution and Secret-Masked Step Diagnostics

Output-first step diagnostics combining live remote SSH `stdout` (Step 1) with an on-demand `Command & environment` tab (Step 2) recording the SSH target, isolated working directory, copyable shell invocation, and sorted environment variable table (`YARDDOG_*` release variables plus secrets scrubbed as `***`).

<img src="./images/deployment-step-output.png" alt="YardDog — Deployment step execution details with live output and masked command environment" width="100%">

---

<a id="release-snapshot"></a>
## Immutable Release Snapshot and Stage Promotion Gates

Ordered stage progression track (`staging` &rarr; `production`), next-stage promotion callout, SHA-256 digest-pinned container packages, deployment history, and content-addressed snapshot of the project's configuration and scripts.

<img src="./images/release-stages.png" alt="YardDog — Release detail view with stage progression and pinned OCI digest" width="100%">

---

<a id="pipelines-dag"></a>
## Declarative Pipeline Stage DAGs

Server-rendered SVG directed acyclic graphs visualizing single-stage, linear multi-stage (`staging` &rarr; `production`), and branching regional canary (`staging` &rarr; `canary-east` / `canary-west` &rarr; `production`) promotion topologies.

<img src="./images/pipelines-topology.png" alt="YardDog — Server-rendered SVG pipeline promotion DAGs" width="100%">

---

<a id="ssh-trust"></a>
## Managed SSH Keys and Explicit Host Fingerprint Trust

Browser-managed Ed25519 SSH keys and explicit `known_hosts` host-key fingerprint verification across every configured SSH target without requiring shell access inside the YardDog container.

<img src="./images/ssh-known-hosts.png" alt="YardDog — Managed SSH keys and verified known_hosts fingerprints" width="100%">

---

<a id="rbac-roles"></a>
## Scoped RBAC Roles and OIDC Group Mappings

Unified authorization workbench combining custom roles, auto-maintained per-project/per-environment/per-repository roles, fine-grained `view` / `deploy` / `deploy-to` grant rules, and OIDC identity provider group mappings.

<img src="./images/rbac-roles-oidc.png" alt="YardDog — RBAC roles, scoped permission rules, and OIDC group mappings" width="100%">

---

<a id="ai-mcp-tools"></a>
## Built-In Agent Skills Discovery and Streamable HTTP MCP Server

Version-matched Agent Skills Discovery `0.2.0` manifest (`/.well-known/agent-skills/index.json` for `npx skills add`) and copy-ready setup snippets for YardDog's permission-scoped Streamable HTTP `/mcp` server.

<img src="./images/mcp-agent-skills.png" alt="YardDog — LLM tools page with Agent Skills discovery and MCP configuration" width="100%">
