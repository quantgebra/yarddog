import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import type { ApiKeyAuthentication, NewApiKey } from "@quantgebra/barnowl-auth/apikey/ApiKeyAuthentication.js";
import type { InviteLink, LocalAuthentication, UserAndInviteLink } from "@quantgebra/barnowl-auth/local/LocalAuthentication.js";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import { WorkerHttpClient } from "@quantgebra/workdog-worker/client/worker-http-client.js";
import { WorkerDaemon } from "@quantgebra/workdog-worker/daemon/worker-daemon.js";
import { StepProcessRunner } from "@quantgebra/workdog-worker/execution/step-process-runner.js";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { GrantRule } from "@quantgebra/yarddog-server/permissions/GrantRule.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/server/ServerVersion.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer, JsonAnswer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const ADMIN_PASSWORD: string = "correct horse battery staple";
const DEPLOY_SECRET_VALUE: string = "super_secret_deploy_token_9999";
const WORKER_TARGET_SECRET_VALUE: string = "worker_target_secret_8888";
const PUBLIC_URL: string = "https://deploy.acme.example";
const POLL_INTERVAL_MILLISECONDS: number = 50;
const MAXIMUM_POLL_ATTEMPTS_COUNT: number = 240;

// =====================================================================================================================
// shapes returned by the worker token, worker fleet, release, deployment, and process-run REST endpoints
type MintedWorkerTokenBody = {
    rawToken: string;
    token: {
        id: string;
        name: string;
        tokenPrefix: string;
        targetId: string | null;
        targetName: string | null;
    };
};

// =====================================================================================================================
// one entry returned by GET /api/workers
type WorkerFleetEntryBody = {
    targetId: string;
    targetName: string;
    status: "online" | "offline";
    activeSlots: number;
    maximumConcurrency: number;
    tags: string[];
};

// =====================================================================================================================
// payload returned by GET /api/workers
type WorkerFleetListBody = {
    workers: WorkerFleetEntryBody[];
};

// =====================================================================================================================
// payload returned by POST /api/projects/:projectId/releases
type CreatedReleaseBody = {
    id: string;
    version: string;
};

// =====================================================================================================================
// payload returned by POST and GET /api/deployments
type DeploymentSummaryBody = {
    id: string;
    status: string;
    processRunId: string | null;
    errorMessage: string | null;
};

// =====================================================================================================================
// step entry inside GET /api/process-runs/:runId
type ProcessRunStepBody = {
    stepId: string;
    stepName: string;
    status: string;
    outputs?: Record<string, string>;
    summaryMarkdown?: string;
    summaryHtml?: string;
};

// =====================================================================================================================
// payload returned by GET /api/process-runs/:runId
type ProcessRunDetailBody = {
    runId: string;
    status: string;
    steps: ProcessRunStepBody[];
};

// =====================================================================================================================
// payload returned by GET /api/process-runs/:runId/steps/:stepId/outputs
type StepOutputsEndpointBody = {
    outputs: Record<string, string>;
    summaryMarkdown: string | null;
    summaryHtml: string | null;
};

// =====================================================================================================================
// ids and directory paths of the temporary worker-backed YardDog configuration repository
type WorkerFixturePaths = {
    configDirectory: string;
    snapshotDirectory: string;
    logDirectory: string;
    credentialsDirectory: string;
    actionCacheDirectory: string;
    workerWorkRootDirectory: string;
    actionScriptPath: string;
    projectId: string;
    environmentId: string;
    workerTargetId: string;
};

// =====================================================================================================================
// live server, authenticated admin browser, and API key used across the end-to-end worker deployment verification
type RunningWorkerWorld = {
    fixtures: WorkerFixturePaths;
    deployServer: DeployServer;
    httpServer: HttpServer;
    baseUrl: string;
    adminBrowser: TestBrowser;
    adminApiKey: string;
};

// =====================================================================================================================
// verifies worker token isolation, live WorkerDaemon presence, snapshotted ActionStep + RunStep deployment, STEP_OUTPUT
// forwarding, XSS-safe STEP_SUMMARY rendering, and secret masking end to end
async function runWorkerDeploymentEndToEnd(): Promise<void> {
    const rootDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-worker-e2e-"));

    try {
        const fixtures: WorkerFixturePaths = await writeWorkerFixtureRepository(rootDirectory);
        const world: RunningWorkerWorld = await startWorkerWorld(fixtures);

        try {
            const activeWorkerToken: string = await verifyTokenMintingIsolationAndRevocation(world);
            await verifyLiveWorkerDaemonAndDeployment(world, activeWorkerToken);
        }
        finally {
            await world.httpServer.stop();
            await world.deployServer.close();
        }
    }
    finally {
        await fs.rm(
            rootDirectory,
            {
                recursive: true,
                force: true,
            },
        );
    }
}

// =====================================================================================================================
// writes a complete YardDog configuration repository with a worker target, local reusable action, RunStep consumer,
// package repository, environment, pipeline, project, and server secrets
async function writeWorkerFixtureRepository(rootDirectory: string): Promise<WorkerFixturePaths> {
    const configDirectory: string = path.join(rootDirectory, "config");
    const snapshotDirectory: string = path.join(rootDirectory, "snapshots");
    const logDirectory: string = path.join(rootDirectory, "logs");
    const credentialsDirectory: string = path.join(rootDirectory, "credentials");
    const actionCacheDirectory: string = path.join(rootDirectory, "action-cache");
    const workerWorkRootDirectory: string = path.join(rootDirectory, "worker-work");
    const packageSourceDirectory: string = path.join(rootDirectory, "packages", "demo-service", "2.5.0");

    const workerTargetId: string = crypto.randomUUID();
    const packageRepositoryId: string = crypto.randomUUID();
    const actionId: string = crypto.randomUUID();
    const processId: string = crypto.randomUUID();
    const environmentId: string = crypto.randomUUID();
    const pipelineId: string = crypto.randomUUID();
    const projectId: string = crypto.randomUUID();

    await fs.mkdir(path.join(configDirectory, "targets"), { recursive: true });
    await fs.mkdir(path.join(configDirectory, "package-repositories"), { recursive: true });
    await fs.mkdir(path.join(configDirectory, "actions", "deploy-bundle"), { recursive: true });
    await fs.mkdir(path.join(configDirectory, "processes", "scripts"), { recursive: true });
    await fs.mkdir(path.join(configDirectory, "environments"), { recursive: true });
    await fs.mkdir(path.join(configDirectory, "pipelines"), { recursive: true });
    await fs.mkdir(path.join(configDirectory, "projects"), { recursive: true });
    await fs.mkdir(credentialsDirectory, { recursive: true });
    await fs.mkdir(actionCacheDirectory, { recursive: true });
    await fs.mkdir(workerWorkRootDirectory, { recursive: true });
    await fs.mkdir(packageSourceDirectory, { recursive: true });

    await fs.writeFile(path.join(packageSourceDirectory, "artifact.txt"), "demo-service-2.5.0\n");

    const deploySecretJsonText: string = JSON.stringify({ value: DEPLOY_SECRET_VALUE });
    const workerTargetSecretJsonText: string = JSON.stringify({ value: WORKER_TARGET_SECRET_VALUE });

    await fs.writeFile(path.join(credentialsDirectory, "deploy-api-token.json"), deploySecretJsonText);
    await fs.writeFile(path.join(credentialsDirectory, "worker-target-secret.json"), workerTargetSecretJsonText);

    const workerTargetJsonText: string = JSON.stringify(
        {
            id: workerTargetId,
            name: "edge-worker-1",
            type: "worker",
            workDirectory: "deployments",
            tags: ["edge", "linux"],
            variables: {
                WORKER_REGION: "us-east-1",
                WORKER_API_SECRET: { secret: "worker-target-secret" },
            },
            instance: {
                maximumConcurrency: 2,
            },
        },
        null,
        2,
    );

    await fs.writeFile(path.join(configDirectory, "targets", "edge-worker-1.target.json"), workerTargetJsonText);

    const packageRepositoryJsonText: string = JSON.stringify(
        {
            id: packageRepositoryId,
            name: "local-bundles",
            plugin: "quantgebra.package-repository.directory.DirectoryPackageRepositoryPlugin",
            instance: {
                path: path.join(rootDirectory, "packages"),
            },
        },
        null,
        2,
    );

    await fs.writeFile(
        path.join(configDirectory, "package-repositories", "local-bundles.package-repository.json"),
        packageRepositoryJsonText,
    );

    const actionScriptPath: string = path.join(configDirectory, "actions", "deploy-bundle", "run-deploy.sh");
    const actionJsonText: string = JSON.stringify(
        {
            id: actionId,
            name: "deploy-bundle",
            description: "Deploys the release package and emits STEP_OUTPUT and STEP_SUMMARY",
            inputs: {
                packageVersion: {
                    type: "string",
                    isRequired: true,
                },
                releaseLabel: {
                    type: "string",
                    isRequired: true,
                },
                apiToken: {
                    type: "secret",
                    isRequired: true,
                },
            },
            outputs: ["deployed_url", "masked_probe"],
            run: {
                shell: "bash",
                scriptPath: "run-deploy.sh",
            },
        },
        null,
        2,
    );

    await fs.writeFile(
        path.join(configDirectory, "actions", "deploy-bundle", "deploy-bundle.action.json"),
        actionJsonText,
    );

    const initialActionScriptLines: string[] = [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "helper_msg=\"$(cat \"$(dirname \"$0\")/helper.txt\")\"",
        "echo \"action deploying ${INPUT_PACKAGE_VERSION} for release ${INPUT_RELEASE_LABEL} (${helper_msg})\"",
        "echo \"leaked action secret: ${INPUT_API_TOKEN}\"",
        "echo \"deployed_url=https://edge.acme.example/releases/${INPUT_PACKAGE_VERSION}\" >> \"$STEP_OUTPUT\"",
        "echo \"masked_probe=token-${INPUT_API_TOKEN}\" >> \"$STEP_OUTPUT\"",
        "{",
        "  echo \"### Bundle Deployed\"",
        "  echo \"\"",
        "  echo \"- Package version: \\\`${INPUT_PACKAGE_VERSION}\\\`\"",
        "  echo \"- Secret check: ${INPUT_API_TOKEN}\"",
        "  echo \"<script>alert('xss')</script>\"",
        "} >> \"$STEP_SUMMARY\"",
        "",
    ];

    await fs.writeFile(actionScriptPath, initialActionScriptLines.join("\n"), { mode: 0o755 });
    await fs.writeFile(
        path.join(configDirectory, "actions", "deploy-bundle", "helper.txt"),
        "snapshot-v1",
    );

    const verifyScriptPath: string = path.join(configDirectory, "processes", "scripts", "verify-rollout.sh");
    const verifyScriptLines: string[] = [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "echo \"verifying ${deployed_url} in ${YARDDOG_ENVIRONMENT} (${WORKER_REGION})\"",
        "echo \"worker secret check: ${WORKER_API_SECRET}\"",
        "echo \"verified_endpoint=${deployed_url}/healthz\" >> \"$STEP_OUTPUT\"",
        "{",
        "  echo \"| Check | Result |\"",
        "  echo \"| --- | --- |\"",
        "  echo \"| Endpoint | \\\`${deployed_url}/healthz\\\` |\"",
        "} >> \"$STEP_SUMMARY\"",
        "",
    ];

    await fs.writeFile(verifyScriptPath, verifyScriptLines.join("\n"), { mode: 0o755 });

    const processJsonText: string = JSON.stringify(
        {
            id: processId,
            name: "Worker rollout",
            steps: [
                {
                    name: "Deploy bundle via action",
                    targets: {
                        allOf: ["edge"],
                        anyOf: [],
                        noneOf: [],
                    },
                    plugin: "quantgebra.step.action.ActionStepPlugin",
                    instance: {
                        action: "deploy-bundle",
                        with: {
                            packageVersion: { variable: "YARDDOG_PACKAGE_APP_VERSION" },
                            releaseLabel: { variable: "YARDDOG_RELEASE_VERSION" },
                            apiToken: { secret: "deploy-api-token" },
                        },
                    },
                },
                {
                    name: "Verify rollout via run step",
                    targets: {
                        allOf: ["edge"],
                        anyOf: [],
                        noneOf: [],
                    },
                    plugin: "quantgebra.step.run.RunStepPlugin",
                    instance: {
                        shell: "bash",
                        scriptPath: "scripts/verify-rollout.sh",
                    },
                },
            ],
        },
        null,
        2,
    );

    await fs.writeFile(path.join(configDirectory, "processes", "worker-rollout.process.json"), processJsonText);

    const environmentJsonText: string = JSON.stringify(
        {
            id: environmentId,
            name: "EdgeProd",
            targets: ["edge-worker-1"],
            variables: {
                ENVIRONMENT_TIER: "production",
            },
        },
        null,
        2,
    );

    await fs.writeFile(path.join(configDirectory, "environments", "edge-prod.environment.json"), environmentJsonText);

    const pipelineJsonText: string = JSON.stringify(
        {
            id: pipelineId,
            name: "direct",
            stages: [
                {
                    stage: "edge-prod",
                },
            ],
        },
        null,
        2,
    );

    await fs.writeFile(path.join(configDirectory, "pipelines", "direct.pipeline.json"), pipelineJsonText);

    const projectJsonText: string = JSON.stringify(
        {
            id: projectId,
            name: "Edge App",
            packages: {
                app: {
                    name: "demo-service",
                    packageRepository: "local-bundles",
                },
            },
            processes: {
                deploy: "Worker rollout",
            },
            pipeline: "direct",
            stages: {
                "edge-prod": "EdgeProd",
            },
        },
        null,
        2,
    );

    await fs.writeFile(path.join(configDirectory, "projects", "edge-app.project.json"), projectJsonText);

    const result: WorkerFixturePaths = {
        configDirectory,
        snapshotDirectory,
        logDirectory,
        credentialsDirectory,
        actionCacheDirectory,
        workerWorkRootDirectory,
        actionScriptPath,
        projectId,
        environmentId,
        workerTargetId,
    };

    return result;
}

// =====================================================================================================================
// starts a real DeployServer + HttpServer configured with credentials, action cache, and YARDDOG_PUBLIC_URL
async function startWorkerWorld(fixtures: WorkerFixturePaths): Promise<RunningWorkerWorld> {
    const port: number = await findFreeTcpPort();
    const baseUrl: string = `http://127.0.0.1:${String(port)}`;
    const deployServerConfig: DeployServerConfig = new DeployServerConfig(
        pathsModule.PLUGINS_DIRECTORY,
        ConfigRepositories.fromDirectory(fixtures.configDirectory),
        ":memory:",
        true,
        fixtures.snapshotDirectory,
        fixtures.logDirectory,
        null,
        null,
        fixtures.credentialsDirectory,
        GrantRule.DEFAULT_RULES_JSON,
        "127.0.0.1",
        port,
        false,
        true,
        fixtures.actionCacheDirectory,
        PUBLIC_URL,
    );
    const deployServer: DeployServer = await DeployServer.create(deployServerConfig);

    const firstRepository: PackageRepository | undefined = deployServer.packageRepositories.all()[0];

    if (firstRepository !== undefined) {
        firstRepository.packageVersions = async (): Promise<string[]> => ["2.5.0"];
    }

    const httpServerConfig: HttpServerConfig = new HttpServerConfig(
        "127.0.0.1",
        port,
        path.join(pathsModule.REPOSITORY_ROOT, "yarddog-server", "ui"),
        HttpServerConfig.DEFAULT_SKILLS_DIRECTORY,
        ServerVersion.load(),
        false,
        HttpServerConfig.DEFAULT_THROTTLE_SETTINGS,
        true,
    );
    const httpServer: HttpServer = new HttpServer(deployServer, httpServerConfig);

    await httpServer.start();
    await seedAdminAccount(deployServer, "admin", ADMIN_PASSWORD);

    const adminApiKey: string = await mintUserApiKey(deployServer, "admin");
    const adminBrowser: TestBrowser = new TestBrowser(baseUrl);
    const loginAnswer: Answer = await adminBrowser.login("admin", ADMIN_PASSWORD);

    assert.equal(loginAnswer.status, 303);

    const result: RunningWorkerWorld = {
        fixtures,
        deployServer,
        httpServer,
        baseUrl,
        adminBrowser,
        adminApiKey,
    };

    return result;
}

// =====================================================================================================================
// finds an unused loopback port so HttpServer can bind cleanly in parallel test runs
async function findFreeTcpPort(): Promise<number> {
    const probeServer: net.Server = net.createServer();

    await new Promise<void>((resolve) => {
        probeServer.listen(0, "127.0.0.1", resolve);
    });

    const address: net.AddressInfo = probeServer.address() as net.AddressInfo;
    const result: number = address.port;

    await new Promise<void>((resolve) => {
        probeServer.close(() => resolve());
    });

    return result;
}

// =====================================================================================================================
// creates a local administrator user through Barnowl's invite flow
async function seedAdminAccount(deployServer: DeployServer, username: string, password: string): Promise<void> {
    const localAuthentication: LocalAuthentication | null = deployServer.localAuthentication;

    if (localAuthentication === null) {
        throw new Error("Expected localAuthentication to be enabled on DeployServer.");
    }

    const inviteLink: InviteLink = await deployServer.entityManager.transactional(
        async (entityManager: EntityManager): Promise<InviteLink> => {
            await RoleRecord.createMissing(entityManager, ["administrators"]);
            const roles: RoleRecord[] = await RoleRecord.listByNames(entityManager, ["administrators"]);
            const invited: UserAndInviteLink = await localAuthentication.invite(
                entityManager,
                null,
                {
                    username,
                    displayName: "Administrator",
                },
            );

            await UserRoleRecord.setUserRoles(entityManager, invited.user, roles);
            const result: InviteLink = invited.link;

            return result;
        },
    );
    const inviteToken: string = inviteLink.path.split("/invite/")[1] ?? "";

    await deployServer.entityManager.transactional(
        (entityManager: EntityManager) => localAuthentication.acceptInvite(entityManager, inviteToken, password),
    );
}

// =====================================================================================================================
// mints a Barnowl yd_... personal API key for the administrator account
async function mintUserApiKey(deployServer: DeployServer, username: string): Promise<string> {
    const apiKeyAuthentication: ApiKeyAuthentication | null = deployServer.apiKeyAuthentication;

    if (apiKeyAuthentication === null) {
        throw new Error("Expected apiKeyAuthentication to be enabled on DeployServer.");
    }

    const result: string = await deployServer.entityManager.transactional(
        async (entityManager: EntityManager): Promise<string> => {
            const user: UserRecord | null = await UserRecord.findByIssuerAndUsername(
                entityManager,
                AuthService.LOCAL,
                username,
            );

            if (user === null) {
                throw new Error(`Missing test user ${username}.`);
            }

            const createdKey: NewApiKey = apiKeyAuthentication.create(
                entityManager,
                user,
                user,
                {
                    name: "e2e-admin-key",
                    expiresInDays: null,
                },
            );
            const result: string = createdKey.token;

            return result;
        },
    );

    return result;
}

// =====================================================================================================================
// mints worker tokens, verifies admin UI pages, enforces wd_ vs yd_ token domain separation, and tests token revocation
async function verifyTokenMintingIsolationAndRevocation(world: RunningWorkerWorld): Promise<string> {
    const tokensPageBefore: Answer = await world.adminBrowser.get("/admin/worker-tokens");

    assert.equal(tokensPageBefore.status, 200);
    assert.match(tokensPageBefore.text, /Worker tokens/);

    const newTokenFormPage: Answer = await world.adminBrowser.get("/admin/worker-tokens/new");

    assert.equal(newTokenFormPage.status, 200);
    assert.match(newTokenFormPage.text, /edge-worker-1/);

    const apiCaller: TestBrowser = new TestBrowser(world.baseUrl);
    apiCaller.useApiKey(world.adminApiKey);

    // mint a token that we will immediately revoke and confirm cannot poll /api/worker/lease
    const disposableMintAnswer: JsonAnswer = await apiCaller.json(
        "POST",
        "/api/admin/worker-tokens",
        {
            name: "disposable-edge-token",
            scopeKind: "tags",
            allowedTags: ["edge"],
        },
    );

    assert.equal(disposableMintAnswer.status, 201);
    const disposableBody: MintedWorkerTokenBody = disposableMintAnswer.body as MintedWorkerTokenBody;
    assert.ok(disposableBody.rawToken.startsWith("wd_"));

    const revokeAnswer: JsonAnswer = await apiCaller.json(
        "POST",
        `/api/worker-tokens/${disposableBody.token.id}/revoke`,
        {},
    );

    assert.equal(revokeAnswer.status, 200);

    const revokedWatchResponse: Response = await fetch(`${world.baseUrl}/api/worker/watches`, {
        headers: {
            authorization: `Bearer ${disposableBody.rawToken}`,
        },
    });

    assert.equal(revokedWatchResponse.status, 401);

    // mint the target-bound wd_... token for edge-worker-1
    const activeMintAnswer: JsonAnswer = await apiCaller.json(
        "POST",
        "/api/worker-tokens",
        {
            name: "edge-worker-1-primary",
            scopeKind: "target",
            targetId: world.fixtures.workerTargetId,
        },
    );

    assert.equal(activeMintAnswer.status, 201);
    const activeBody: MintedWorkerTokenBody = activeMintAnswer.body as MintedWorkerTokenBody;
    const result: string = activeBody.rawToken;

    assert.ok(result.startsWith("wd_"));
    assert.equal(activeBody.token.targetName, "edge-worker-1");

    // wd_... worker tokens must be rejected on regular /api/* and /mcp endpoints
    const wdOnProjectsResponse: Response = await fetch(`${world.baseUrl}/api/projects`, {
        headers: {
            authorization: `Bearer ${result}`,
        },
    });

    assert.equal(wdOnProjectsResponse.status, 401);

    const wdOnWorkersApiResponse: Response = await fetch(`${world.baseUrl}/api/workers`, {
        headers: {
            authorization: `Bearer ${result}`,
        },
    });

    assert.equal(wdOnWorkersApiResponse.status, 401);

    const wdOnMcpResponse: Response = await fetch(`${world.baseUrl}/mcp`, {
        method: "POST",
        headers: {
            authorization: `Bearer ${result}`,
            "content-type": "application/json",
        },
        body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/list",
        }),
    });

    assert.equal(wdOnMcpResponse.status, 401);

    // yd_... user API keys and unauthenticated requests must be rejected on /api/worker/* (including bundle download)
    const unauthBundleResponse: Response = await fetch(`${world.baseUrl}/api/worker/bundle/workdog.mjs`);

    assert.equal(unauthBundleResponse.status, 401);

    const ydOnBundleResponse: Response = await fetch(`${world.baseUrl}/api/worker/bundle/workdog.mjs`, {
        headers: {
            authorization: `Bearer ${world.adminApiKey}`,
        },
    });

    assert.equal(ydOnBundleResponse.status, 401);

    const ydOnWorkerWatchesResponse: Response = await fetch(`${world.baseUrl}/api/worker/watches`, {
        headers: {
            authorization: `Bearer ${world.adminApiKey}`,
        },
    });

    assert.equal(ydOnWorkerWatchesResponse.status, 401);

    const ydOnWorkerLeaseResponse: Response = await fetch(`${world.baseUrl}/api/worker/lease`, {
        method: "POST",
        headers: {
            authorization: `Bearer ${world.adminApiKey}`,
            "content-type": "application/json",
        },
        body: JSON.stringify({}),
    });

    assert.equal(ydOnWorkerLeaseResponse.status, 401);

    // valid wd_... token reaches /api/worker/watches directly and sees hasFileWatches: false
    const validWatchesResponse: Response = await fetch(
        `${world.baseUrl}/api/worker/watches?targetName=edge-worker-1`,
        {
            headers: {
                authorization: `Bearer ${result}`,
            },
        },
    );

    assert.equal(validWatchesResponse.status, 200);
    const watchesJson: { hasFileWatches: boolean; watches: unknown[] } =
        (await validWatchesResponse.json()) as { hasFileWatches: boolean; watches: unknown[] };
    assert.equal(watchesJson.hasFileWatches, false);
    assert.deepEqual(watchesJson.watches, []);

    // valid wd_... token downloads GET /api/worker/bundle/workdog.mjs with SHA-256, version headers, and 304 ETag cache
    const bundleResponse: Response = await fetch(`${world.baseUrl}/api/worker/bundle/workdog.mjs`, {
        headers: {
            authorization: `Bearer ${result}`,
        },
    });

    assert.equal(bundleResponse.status, 200);
    assert.match(bundleResponse.headers.get("content-type") ?? "", /text\/javascript/);
    const bundleVersionHeader: string = bundleResponse.headers.get("x-workdog-version") ?? "";
    const bundleShaHeader: string = bundleResponse.headers.get("x-content-sha256") ?? "";
    const bundleEtagHeader: string = bundleResponse.headers.get("etag") ?? "";
    const bundleSourceText: string = await bundleResponse.text();
    const computedBundleSha: string = crypto.createHash("sha256").update(bundleSourceText, "utf8").digest("hex");

    assert.match(bundleVersionHeader, /^[0-9]+\.[0-9]+\.[0-9]+/);
    assert.equal(bundleShaHeader, computedBundleSha);
    assert.equal(bundleEtagHeader, `"${computedBundleSha}"`);
    assert.ok(bundleSourceText.length > 1024);

    const cachedBundleResponse: Response = await fetch(`${world.baseUrl}/api/worker/bundle/workdog.mjs`, {
        headers: {
            authorization: `Bearer ${result}`,
            "if-none-match": bundleEtagHeader,
        },
    });

    assert.equal(cachedBundleResponse.status, 304);

    return result;
}

// =====================================================================================================================
// launches a real WorkerDaemon, verifies /workers + /workers/install, deploys a snapshotted release, and checks outputs
async function verifyLiveWorkerDaemonAndDeployment(world: RunningWorkerWorld, workerToken: string): Promise<void> {
    const apiCaller: TestBrowser = new TestBrowser(world.baseUrl);
    apiCaller.useApiKey(world.adminApiKey);

    // before WorkerDaemon starts, /api/workers reports edge-worker-1 as offline and deployment readiness refuses launch
    const offlineFleetAnswer: JsonAnswer = await apiCaller.json("GET", "/api/workers", undefined);
    const offlineFleet: WorkerFleetListBody = offlineFleetAnswer.body as WorkerFleetListBody;

    assert.equal(offlineFleet.workers.length, 1);
    assert.equal(offlineFleet.workers[0]?.targetName, "edge-worker-1");
    assert.equal(offlineFleet.workers[0]?.status, "offline");

    const installPage: Answer = await world.adminBrowser.get("/workers/install?target=edge-worker-1");

    assert.equal(installPage.status, 200);
    assert.match(installPage.text, /https:\/\/deploy\.acme\.example/);
    assert.match(installPage.text, /\/api\/worker\/bundle\/workdog\.mjs/);
    assert.match(installPage.text, /SHA-256\s*<code>[0-9a-f]{64}<\/code>/);
    assert.match(installPage.text, /Authorization: Bearer/);
    assert.match(installPage.text, /@quantgebra\/workdog-worker@[0-9]+\.[0-9]+\.[0-9]+/);
    assert.match(installPage.text, /ghcr\.io\/quantgebra\/workdog:[0-9]+\.[0-9]+\.[0-9]+/);
    assert.match(installPage.text, /workdog\.service/);
    assert.match(installPage.text, /nssm/i);

    // create release 2.5.0-rc1 first, then mutate the local action script on disk to prove snapshot immutability
    const createReleaseAnswer: JsonAnswer = await apiCaller.json(
        "POST",
        "/api/releases",
        {
            projectId: world.fixtures.projectId,
            version: "2.5.0-rc1",
            packageVersions: {
                app: "2.5.0",
            },
            note: "Worker E2E release",
        },
    );

    assert.equal(createReleaseAnswer.status, 201);
    const createdRelease: CreatedReleaseBody = createReleaseAnswer.body as CreatedReleaseBody;

    await fs.writeFile(
        path.join(path.dirname(world.fixtures.actionScriptPath), "helper.txt"),
        "mutated-after-release",
    );

    // while the worker is offline, POST /api/deployments refuses because TargetReadiness sees no live worker
    const offlineDeployAttempt: JsonAnswer = await apiCaller.json(
        "POST",
        "/api/deployments",
        {
            releaseId: createdRelease.id,
            environmentId: world.fixtures.environmentId,
        },
    );

    assert.equal(offlineDeployAttempt.status, 422);
    const offlineErrorBody: { error: string; message: string } =
        offlineDeployAttempt.body as { error: string; message: string };
    assert.match(offlineErrorBody.message, /no online workdog agent connected/);

    // start the real WorkerDaemon against yarddog-server's /api/worker endpoint
    const workerHttpClient: WorkerHttpClient = new WorkerHttpClient({
        baseUrl: world.baseUrl,
        workerToken,
    });
    const stepProcessRunner: StepProcessRunner = new StepProcessRunner(world.fixtures.workerWorkRootDirectory);
    const daemonErrors: string[] = [];
    const workerDaemon: WorkerDaemon = new WorkerDaemon({
        httpClient: workerHttpClient,
        processRunner: stepProcessRunner,
        targetName: "edge-worker-1",
        maximumConcurrency: 2,
        logFlushIntervalMilliseconds: 40,
        heartbeatIntervalMilliseconds: 200,
        pollErrorBackoffMilliseconds: 50,
        onError: (message: string) => {
            daemonErrors.push(message);
        },
    });

    workerDaemon.start();

    try {
        await waitUntilWorkerOnline(apiCaller, "edge-worker-1");

        const workersHtmlPage: Answer = await world.adminBrowser.get("/workers");

        assert.equal(workersHtmlPage.status, 200);
        assert.match(workersHtmlPage.text, /edge-worker-1/);
        assert.match(workersHtmlPage.text, /online/);
        assert.equal(workerDaemon.hasSuspendedFileWatching(), true);

        const launchAnswer: JsonAnswer = await apiCaller.json(
            "POST",
            "/api/deployments",
            {
                releaseId: createdRelease.id,
                environmentId: world.fixtures.environmentId,
                note: "Deploy over outbound workdog worker",
            },
        );

        assert.equal(launchAnswer.status, 202);
        const launchedDeployment: DeploymentSummaryBody = launchAnswer.body as DeploymentSummaryBody;
        const completedDeployment: DeploymentSummaryBody = await waitUntilDeploymentFinished(
            apiCaller,
            launchedDeployment.id,
        );

        assert.equal(
            completedDeployment.status,
            "success",
            `Deployment failed: ${completedDeployment.errorMessage ?? "unknown"} `
            + `(daemon errors: ${daemonErrors.join("; ")})`,
        );
        assert.notEqual(completedDeployment.processRunId, null);

        const processRunId: string = completedDeployment.processRunId ?? "";
        const runDetailAnswer: JsonAnswer = await apiCaller.json(
            "GET",
            `/api/process-runs/${processRunId}`,
            undefined,
        );

        assert.equal(runDetailAnswer.status, 200);
        const runDetail: ProcessRunDetailBody = runDetailAnswer.body as ProcessRunDetailBody;
        assert.equal(runDetail.status, "success");
        assert.equal(runDetail.steps.length, 2);

        const actionStepRun: ProcessRunStepBody | undefined = runDetail.steps[0];
        const verifyStepRun: ProcessRunStepBody | undefined = runDetail.steps[1];

        assert.notEqual(actionStepRun, undefined);
        assert.notEqual(verifyStepRun, undefined);

        // verify cross-step STEP_OUTPUT values, secret masking, and XSS-safe STEP_SUMMARY HTML on both steps
        assert.deepEqual(actionStepRun?.outputs, {
            deployed_url: "https://edge.acme.example/releases/2.5.0",
            masked_probe: "token-***",
        });
        assert.match(actionStepRun?.summaryHtml ?? "", /<h4>Bundle Deployed<\/h4>/);
        assert.match(actionStepRun?.summaryHtml ?? "", /<code>2\.5\.0<\/code>/);
        assert.doesNotMatch(actionStepRun?.summaryHtml ?? "", /<script>/i);
        assert.equal((actionStepRun?.summaryMarkdown ?? "").includes(DEPLOY_SECRET_VALUE), false);
        assert.equal((actionStepRun?.summaryHtml ?? "").includes(DEPLOY_SECRET_VALUE), false);

        assert.deepEqual(verifyStepRun?.outputs, {
            verified_endpoint: "https://edge.acme.example/releases/2.5.0/healthz",
        });
        assert.match(verifyStepRun?.summaryHtml ?? "", /<table>/);
        assert.match(verifyStepRun?.summaryHtml ?? "", /https:\/\/edge\.acme\.example\/releases\/2\.5\.0\/healthz/);

        // verify dedicated GET /api/process-runs/:runId/steps/:stepId/outputs endpoint
        const stepOutputsAnswer: JsonAnswer = await apiCaller.json(
            "GET",
            `/api/process-runs/${processRunId}/steps/${actionStepRun?.stepId ?? ""}/outputs`,
            undefined,
        );

        assert.equal(stepOutputsAnswer.status, 200);
        const stepOutputsBody: StepOutputsEndpointBody = stepOutputsAnswer.body as StepOutputsEndpointBody;
        assert.equal(stepOutputsBody.outputs.deployed_url, "https://edge.acme.example/releases/2.5.0");
        assert.equal(stepOutputsBody.outputs.masked_probe, "token-***");
        assert.doesNotMatch(stepOutputsBody.summaryHtml ?? "", /<script>/i);

        // verify stdout logs ran the snapshotted v1 action bundle and masked both secrets
        const firstStepStdoutAnswer: Answer = await apiCaller.get(
            `/api/process-runs/${processRunId}/steps/${actionStepRun?.stepId ?? ""}/stdout`,
        );

        assert.equal(firstStepStdoutAnswer.status, 200);
        assert.match(
            firstStepStdoutAnswer.text,
            /action deploying 2\.5\.0 for release 2\.5\.0-rc1 \(snapshot-v1\)/,
        );
        assert.doesNotMatch(firstStepStdoutAnswer.text, /mutated-after-release/);
        assert.equal(firstStepStdoutAnswer.text.includes(DEPLOY_SECRET_VALUE), false);
        assert.match(firstStepStdoutAnswer.text, /leaked action secret: \*\*\*/);

        const secondStepStdoutAnswer: Answer = await apiCaller.get(
            `/api/process-runs/${processRunId}/steps/${verifyStepRun?.stepId ?? ""}/stdout`,
        );

        assert.equal(secondStepStdoutAnswer.status, 200);
        assert.match(
            secondStepStdoutAnswer.text,
            /verifying https:\/\/edge\.acme\.example\/releases\/2\.5\.0 in EdgeProd \(us-east-1\)/,
        );
        assert.equal(secondStepStdoutAnswer.text.includes(WORKER_TARGET_SECRET_VALUE), false);
        assert.match(secondStepStdoutAnswer.text, /worker secret check: \*\*\*/);

        // verify the HTML deployment detail view renders STEP_OUTPUT and sanitized STEP_SUMMARY Markdown without leaks
        const deploymentPage: Answer = await world.adminBrowser.get(`/deployments/${completedDeployment.id}`);

        assert.equal(deploymentPage.status, 200);
        assert.match(deploymentPage.text, /<h4>Bundle Deployed<\/h4>/);
        assert.match(deploymentPage.text, /deployed_url/);
        assert.match(deploymentPage.text, /verified_endpoint/);
        assert.doesNotMatch(deploymentPage.text, /<script>alert\('xss'\)<\/script>/i);
        assert.equal(deploymentPage.text.includes(DEPLOY_SECRET_VALUE), false);
        assert.equal(deploymentPage.text.includes(WORKER_TARGET_SECRET_VALUE), false);
    }
    finally {
        await workerDaemon.stop();
    }
}

// =====================================================================================================================
// polls GET /api/workers until the named worker target transitions to online
async function waitUntilWorkerOnline(apiCaller: TestBrowser, targetName: string): Promise<void> {
    let isOnline: boolean = false;

    for (let attempt: number = 0; attempt < MAXIMUM_POLL_ATTEMPTS_COUNT; attempt += 1) {
        if (!isOnline) {
            const fleetAnswer: JsonAnswer = await apiCaller.json("GET", "/api/workers", undefined);
            const fleet: WorkerFleetListBody = fleetAnswer.body as WorkerFleetListBody;
            const matchingWorker: WorkerFleetEntryBody | undefined = fleet.workers.find(
                (item) => item.targetName === targetName,
            );

            if (matchingWorker?.status === "online") {
                isOnline = true;
            }
            else {
                await delayMilliseconds(POLL_INTERVAL_MILLISECONDS);
            }
        }
    }

    assert.equal(isOnline, true, `Timed out waiting for worker "${targetName}" to appear online.`);
}

// =====================================================================================================================
// polls GET /api/deployments/:id until the deployment leaves queued/running status
async function waitUntilDeploymentFinished(
    apiCaller: TestBrowser,
    deploymentId: string,
): Promise<DeploymentSummaryBody> {
    let latestDeployment: DeploymentSummaryBody | null = null;
    let isTerminal: boolean = false;

    for (let attempt: number = 0; attempt < MAXIMUM_POLL_ATTEMPTS_COUNT; attempt += 1) {
        if (!isTerminal) {
            const answer: JsonAnswer = await apiCaller.json("GET", `/api/deployments/${deploymentId}`, undefined);
            const body: DeploymentSummaryBody = answer.body as DeploymentSummaryBody;
            latestDeployment = body;

            const isStillActive: boolean = body.status === "queued" || body.status === "running";

            if (isStillActive) {
                await delayMilliseconds(POLL_INTERVAL_MILLISECONDS);
            }
            else {
                isTerminal = true;
            }
        }
    }

    if (!isTerminal) {
        throw new Error(`Timed out waiting for deployment ${deploymentId} to finish.`);
    }

    if (latestDeployment === null) {
        throw new Error(`No deployment status received for ${deploymentId}.`);
    }

    const result: DeploymentSummaryBody = latestDeployment;

    return result;
}

// =====================================================================================================================
// pauses briefly between status polls in asynchronous end-to-end worker tests
async function delayMilliseconds(milliseconds: number): Promise<void> {
    const timerPromise: Promise<void> = new Promise<void>((resolve) => {
        setTimeout(resolve, milliseconds);
    });

    await timerPromise;
}

test(
    "mints wd_ tokens, connects a real WorkerDaemon, and deploys ActionStep + RunStep with STEP_OUTPUT and STEP_SUMMARY",
    async () => {
        await runWorkerDeploymentEndToEnd();
    },
);
