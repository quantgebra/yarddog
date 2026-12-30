import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { Configuration } from "@quantgebra/yarddog-config/projects/Configuration.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/projects/Configuration.ts";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { ResolvedProcess } from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const tempRoot: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-entity-readmes-"));
    const configDir: string = path.join(tempRoot, "deploy-config");
    const credentialsDir: string = path.join(tempRoot, "credentials");

    try {
        await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, configDir, { recursive: true });
        await fs.mkdir(credentialsDir, { recursive: true });

        await verifyReadmeConfinementRejection(tempRoot, configDir);
        await verifySnapshotHashStabilityAndUiApiMcp(configDir, credentialsDir);
    }
    finally {
        await fs.rm(tempRoot, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
// verifies that an explicit "readme" path escaping the config repository root fails Configuration.check
async function verifyReadmeConfinementRejection(tempRoot: string, configDir: string): Promise<void> {
    const outsideMarkdownFile: string = path.join(tempRoot, "outside.md");
    const badPipelineFile: string = path.join(configDir, "pipelines", "escaping.pipeline.json");

    await fs.writeFile(outsideMarkdownFile, "# Outside\n", "utf8");
    await fs.writeFile(
        badPipelineFile,
        JSON.stringify(
            {
                id: crypto.randomUUID(),
                name: "escaping-pipeline",
                readme: "../../outside.md",
                stages: [{ stage: "dev" }],
            },
            null,
            2,
        ),
        "utf8",
    );

    try {
        const report: ConfigurationReport = await Configuration.check(
            pathsModule.PLUGINS_DIRECTORY,
            ConfigRepositories.fromDirectory(configDir),
        );

        assert.equal(report.problems.length > 0, true);
        assert.match(report.problems.join("\n"), /resolves outside the config repository/);
    }
    finally {
        await fs.rm(badPipelineFile, { force: true });
        await fs.rm(outsideMarkdownFile, { force: true });
    }
}

// =====================================================================================================================
// verifies snapshot hash stability across README edits, materialized snapshot process loading with external readme
// paths, Web UI Overview | README tabs + /environments/:id secret readiness, REST /api/*, and /mcp tool responses
async function verifySnapshotHashStabilityAndUiApiMcp(
    configDir: string,
    credentialsDir: string,
): Promise<void> {
    const projectDir: string = path.join(configDir, "projects", "fixture-project");
    const projectSidecarPath: string = path.join(projectDir, "fixture-project.project.md");
    const docsDir: string = path.join(configDir, "docs");
    const processRunbookPath: string = path.join(docsDir, "deploy-runbook.md");
    const deployProcessJsonPath: string = path.join(projectDir, "processes", "deploy.process.json");
    const prodEnvJsonPath: string = path.join(configDir, "environments", "prod.environment.json");
    const prodEnvSidecarPath: string = path.join(configDir, "environments", "prod.environment.md");
    const webTargetSidecarPath: string = path.join(configDir, "targets", "web-1.target.md");
    const repoSidecarPath: string = path.join(configDir, "package-repositories", "artifacts.package-repository.md");
    const standardPipelineSidecarPath: string = path.join(configDir, "pipelines", "standard.pipeline.md");

    // baseline hash before adding any README files
    const baselineConfig: Configuration<Release> = await Configuration.load<Release>(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(configDir),
    );
    const baselineServer: DeployServer = await DeployServer.create(
        new DeployServerConfig(
            pathsModule.PLUGINS_DIRECTORY,
            ConfigRepositories.fromDirectory(configDir),
            ":memory:",
        ),
    );
    let baselineHash: string | null = null;

    try {
        const baselineProject: Project<Release> = baselineConfig.projects.get(fixtureIdsModule.FIXTURE_PROJECT_ID);
        baselineHash = baselineServer.releaseConfiguration.currentHashOf(baselineProject);
        assert.notEqual(baselineHash, null);
    }
    finally {
        await baselineServer.close();
    }

    // attach sidecar .md files + explicit "readme" on deploy.process.json + literal and secret variables on Prod
    await fs.mkdir(docsDir, { recursive: true });
    await fs.writeFile(
        projectSidecarPath,
        "# Fixture Project Runbook\n\nCheck [Status Page](https://status.example.com) and [Bad](javascript:alert(1)).\n",
        "utf8",
    );
    await fs.writeFile(
        processRunbookPath,
        "## Deploy Process Notes\n\nVerify target mounts before promotion.\n",
        "utf8",
    );

    const deployProcessRaw: string = await fs.readFile(deployProcessJsonPath, "utf8");
    const deployProcessParsed: Record<string, unknown> = JSON.parse(deployProcessRaw) as Record<string, unknown>;
    const processBeforeExplicitReadme: string = deployProcessRaw;

    // first verify sidecar .md files alone leave currentHashOf(project) identical to baselineHash
    await fs.writeFile(
        path.join(projectDir, "processes", "deploy.process.md"),
        "# Temporary sidecar\n",
        "utf8",
    );

    const sidecarOnlyServer: DeployServer = await DeployServer.create(
        new DeployServerConfig(
            pathsModule.PLUGINS_DIRECTORY,
            ConfigRepositories.fromDirectory(configDir),
            ":memory:",
        ),
    );

    try {
        const projectWithSidecars: Project<Release> =
            sidecarOnlyServer.projects.get(fixtureIdsModule.FIXTURE_PROJECT_ID);
        const hashWithSidecars: string | null =
            sidecarOnlyServer.releaseConfiguration.currentHashOf(projectWithSidecars);

        assert.equal(hashWithSidecars, baselineHash);
    }
    finally {
        await sidecarOnlyServer.close();
    }

    // now set explicit "readme" pointing to ../../../docs/deploy-runbook.md (outside project snapshot files!)
    deployProcessParsed.readme = "../../../docs/deploy-runbook.md";
    await fs.writeFile(deployProcessJsonPath, `${JSON.stringify(deployProcessParsed, null, 2)}\n`, "utf8");
    void processBeforeExplicitReadme;

    // enrich Prod environment with both a literal variable and a secret reference so /environments/:id can verify
    // secret readiness without leaking values
    const prodEnvParsed: Record<string, unknown> = JSON.parse(
        await fs.readFile(prodEnvJsonPath, "utf8"),
    ) as Record<string, unknown>;
    prodEnvParsed.variables = {
        PUBLIC_REGION: "super-sensitive-literal-value-never-shown",
        API_SIGNING_KEY: { secret: "prod-signing-key" },
    };
    await fs.writeFile(prodEnvJsonPath, `${JSON.stringify(prodEnvParsed, null, 2)}\n`, "utf8");
    await fs.writeFile(prodEnvSidecarPath, "# Production Environment\n\nChange window: **02:00 UTC**.\n", "utf8");
    await fs.writeFile(webTargetSidecarPath, "# Web-1 Host Notes\n\nPrimary ingress node.\n", "utf8");
    await fs.writeFile(repoSidecarPath, "# Artifacts Registry\n\nHosted internal packages.\n", "utf8");
    await fs.writeFile(standardPipelineSidecarPath, "# Standard Promotion DAG\n\nDev promotes directly to Prod.\n", "utf8");

    const deployServer: DeployServer = await DeployServer.create(
        new DeployServerConfig(
            pathsModule.PLUGINS_DIRECTORY,
            ConfigRepositories.fromDirectory(configDir),
            ":memory:",
            false,
            null,
            null,
            null,
            null,
            credentialsDir,
        ),
    );
    const uiDirectory: string = path.join(pathsModule.REPOSITORY_ROOT, "yarddog-server", "ui");
    const httpServer: HttpServer = new HttpServer(
        deployServer,
        new HttpServerConfig("127.0.0.1", 0, uiDirectory),
    );

    await httpServer.start();

    try {
        // verify materialized snapshot deployProcessOf succeeds when deploy.process.json has external "readme"
        const project: Project<Release> = deployServer.projects.get(fixtureIdsModule.FIXTURE_PROJECT_ID);
        const resolvedFromSnapshot: ResolvedProcess = await deployServer.entityManager.transactional(
            async (entityManager: EntityManager): Promise<ResolvedProcess> => {
                const snapshot = await deployServer.releaseConfiguration.snapshotOf(entityManager, project);
                const releaseRecord: ReleaseRecord = ReleaseRecord.create(
                    entityManager,
                    {
                        id: crypto.randomUUID(),
                        projectId: project.id,
                        version: "1.2.3",
                        createdAt: new Date("2026-03-01T00:00:00.000Z"),
                        createdBy: "tester",
                        createdByName: "Tester",
                        note: null,
                        configHash: snapshot.hash,
                        packages: [
                            {
                                alias: "app",
                                packageName: "fixture-package",
                                packageRepositoryId: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
                                packageVersion: "1.2.3",
                            },
                        ],
                    },
                );

                return deployServer.releaseConfiguration.deployProcessOf(
                    entityManager,
                    project,
                    releaseRecord,
                    false,
                );
            },
        );
        assert.equal(resolvedFromSnapshot.process.name, "Fixture process");

        const baseUrl: string = `http://127.0.0.1:${httpServer.listeningPort()}`;

        // 1. Project detail page: Overview | README tabs + ?tab=readme + safe link rendering
        const projectOverviewResp: Response = await fetch(`${baseUrl}/projects/${fixtureIdsModule.FIXTURE_PROJECT_ID}`);
        const projectOverviewHtml: string = await projectOverviewResp.text();
        assert.equal(projectOverviewResp.status, 200);
        assert.match(projectOverviewHtml, /data-entity-tabs="project-/);
        assert.match(projectOverviewHtml, /Fixture Project Runbook/);
        assert.match(
            projectOverviewHtml,
            /<a href="https:\/\/status\.example\.com" target="_blank" rel="noopener noreferrer">Status Page<\/a>/,
        );
        assert.doesNotMatch(projectOverviewHtml, /href="javascript:/i);
        assert.match(projectOverviewHtml, new RegExp(`href="/environments/${fixtureIdsModule.PROD_ENVIRONMENT_ID}"`));

        const projectReadmeResp: Response = await fetch(
            `${baseUrl}/projects/${fixtureIdsModule.FIXTURE_PROJECT_ID}?tab=readme`,
        );
        const projectReadmeHtml: string = await projectReadmeResp.text();
        assert.equal(projectReadmeResp.status, 200);
        assert.match(projectReadmeHtml, /data-entity-panel="overview" hidden/);
        assert.match(projectReadmeHtml, /data-entity-tab="readme" aria-selected="true"/);

        // 2. Environments list & /environments/:id detail page (secret readiness without exposing values)
        const envListHtml: string = await (await fetch(`${baseUrl}/environments`)).text();
        assert.match(envListHtml, new RegExp(`href="/environments/${fixtureIdsModule.PROD_ENVIRONMENT_ID}"`));

        const prodBeforeSecretResp: Response = await fetch(
            `${baseUrl}/environments/${fixtureIdsModule.PROD_ENVIRONMENT_ID}`,
        );
        const prodBeforeSecretHtml: string = await prodBeforeSecretResp.text();
        assert.equal(prodBeforeSecretResp.status, 200);
        assert.match(prodBeforeSecretHtml, /<h1>Prod<\/h1>/);
        assert.match(prodBeforeSecretHtml, /API_SIGNING_KEY/);
        assert.match(prodBeforeSecretHtml, /prod-signing-key/);
        assert.match(prodBeforeSecretHtml, /not added/);
        assert.match(prodBeforeSecretHtml, /PUBLIC_REGION/);
        assert.doesNotMatch(prodBeforeSecretHtml, /super-sensitive-literal-value-never-shown/);
        assert.match(prodBeforeSecretHtml, /Production Environment/);

        await deployServer.credentialService?.save(
            {
                name: "prod-signing-key",
                kind: "value",
                userName: "",
                password: "",
                value: "top-secret-prod-hmac-value",
            },
            true,
        );

        const prodAfterSecretHtml: string = await (
            await fetch(`${baseUrl}/environments/${fixtureIdsModule.PROD_ENVIRONMENT_ID}?tab=overview`)
        ).text();
        assert.match(prodAfterSecretHtml, /secrets ready/);
        assert.doesNotMatch(prodAfterSecretHtml, /top-secret-prod-hmac-value/);

        // Canary has no README -> no tablist rendered
        const canaryHtml: string = await (
            await fetch(`${baseUrl}/environments/${fixtureIdsModule.CANARY_ENVIRONMENT_ID}`)
        ).text();
        assert.doesNotMatch(canaryHtml, /data-entity-tablist/);

        // 3. Target, Package Repository, Pipelines, and Processes UI tabs
        const webTargetHtml: string = await (
            await fetch(`${baseUrl}/targets/${fixtureIdsModule.WEB_TARGET_ID}?tab=readme`)
        ).text();
        assert.match(webTargetHtml, /Web-1 Host Notes/);
        assert.match(webTargetHtml, /data-entity-panel="overview" hidden/);

        const dbTargetHtml: string = await (
            await fetch(`${baseUrl}/targets/${fixtureIdsModule.DB_TARGET_ID}`)
        ).text();
        assert.doesNotMatch(dbTargetHtml, /data-entity-tablist/);

        const repoHtml: string = await (
            await fetch(`${baseUrl}/package-repositories/${fixtureIdsModule.PACKAGE_REPOSITORY_ID}?tab=readme`)
        ).text();
        assert.match(repoHtml, /Artifacts Registry/);

        const pipelinesHtml: string = await (await fetch(`${baseUrl}/pipelines`)).text();
        assert.match(pipelinesHtml, /Standard Promotion DAG/);
        assert.match(pipelinesHtml, /class="card-tabs"/);

        const processesHtml: string = await (await fetch(`${baseUrl}/processes`)).text();
        assert.match(processesHtml, /Deploy Process Notes/);
        assert.match(processesHtml, /docs\/deploy-runbook\.md/);

        // 4. REST API & MCP responses include readme: { markdown, origin }
        const projectApiJson = (await (
            await fetch(`${baseUrl}/api/projects/${fixtureIdsModule.FIXTURE_PROJECT_ID}`)
        ).json()) as { readme: { markdown: string; origin: { repositoryName: string; file: string } } | null };
        assert.equal(projectApiJson.readme?.origin.file, "projects/fixture-project/fixture-project.project.md");
        assert.match(projectApiJson.readme?.markdown ?? "", /Fixture Project Runbook/);

        const processApiJson = (await (
            await fetch(`${baseUrl}/api/processes/${fixtureIdsModule.FIXTURE_PROJECT_DEPLOY_PROCESS_ID}`)
        ).json()) as { readme: { markdown: string; origin: { repositoryName: string; file: string } } | null };
        assert.equal(processApiJson.readme?.origin.file, "docs/deploy-runbook.md");

        const mcpResp: Response = await fetch(`${baseUrl}/mcp`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                    name: "get_project",
                    arguments: { name: "Fixture Project" },
                },
            }),
        });
        assert.equal(mcpResp.status, 200);
        const mcpBody = (await mcpResp.json()) as { result: { content: { text: string }[] } };
        const mcpProjectText: string = mcpBody.result.content[0]?.text ?? "";
        assert.match(mcpProjectText, /Fixture Project Runbook/);
        assert.match(mcpProjectText, /fixture-project\.project\.md/);
    }
    finally {
        await httpServer.stop();
        await deployServer.close();
    }
}

test("entity READMEs, /environments/:id detail page, snapshot hash stability, REST API, and MCP", async () => {
    await runScenarios();
});
