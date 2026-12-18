import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { AuthService } from "@quantgebra/barnowl-auth/AuthService.js";
import { RoleRecord } from "@quantgebra/barnowl-rbac/RoleRecord.js";
import { UserRoleRecord } from "@quantgebra/barnowl-rbac/UserRoleRecord.js";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import type { ProcessRunner } from "@quantgebra/yarddog-runtime/automation/ProcessRunner.ts";
import type { TargetRunOptions } from "@quantgebra/yarddog-runtime/automation/TargetExecutor.ts";
import {
    RunnableTarget,
    RunnableTargetExecutor,
} from "@quantgebra/yarddog-runtime/tests/support/RunnableTarget.ts";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const PASSWORD: string = "correct horse battery staple";

// =====================================================================================================================
// an in-memory target that writes deterministic stdout and stderr lines so MCP deployments run without spawning SSH
class McpTestTarget extends RunnableTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    constructor() {
        super({
            id: "00000000-0000-4000-8000-000000000999",
            name: "mcp-target",
            workDirectory: "unused",
            tags: ["unix", "db", "web"],
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return "mcp-target";
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(command: Command, options: TargetRunOptions): Promise<void> {
        void command;
        options.output?.writeStdout("deploy step stdout ok\n");
        options.output?.writeStderr("deploy step stderr trace\n");
        await options.output?.waitForWrites();
    }
}

// =====================================================================================================================
// a parsed JSON-RPC 2.0 response from POST /mcp
type McpRpcAnswer = {
    status: number;
    body: {
        jsonrpc?: string;
        id?: string | number | null;
        result?: unknown;
        error?: {
            code: number;
            message: string;
        };
    } | null;
};

// =====================================================================================================================
// sends one JSON-RPC 2.0 payload to /mcp with an optional Bearer token
async function postMcp(
    baseUrl: string,
    payload: unknown,
    apiKey: string | null = null,
    endpointPath: string = "/mcp",
): Promise<McpRpcAnswer> {
    const headers: Record<string, string> = {
        "content-type": "application/json",
    };

    if (apiKey !== null) {
        headers.authorization = `Bearer ${apiKey}`;
    }

    const response: Response = await fetch(`${baseUrl}${endpointPath}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
    });
    const text: string = await response.text();
    const body: McpRpcAnswer["body"] = text === "" ? null : JSON.parse(text) as McpRpcAnswer["body"];

    return {
        status: response.status,
        body,
    };
}

// =====================================================================================================================
// calls tools/call over /mcp and returns the tool result block
async function callMcpTool(
    baseUrl: string,
    apiKey: string,
    toolName: string,
    toolArguments?: Record<string, unknown>,
): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }> {
    const answer: McpRpcAnswer = await postMcp(
        baseUrl,
        {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
                name: toolName,
                ...(toolArguments === undefined ? {} : { arguments: toolArguments }),
            },
        },
        apiKey,
    );

    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body?.error, undefined, JSON.stringify(answer.body));

    return answer.body?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
}

test("MCP endpoint enforces API-key authentication, Streamable HTTP status codes, and JSON-RPC framing", async () => {
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer({});

    try {
        await authServersModule.createLocalUser(server, "viewer", ["global-viewers"], PASSWORD);
        const viewerKey: string = await authServersModule.createApiKey(server, "viewer");

        // unauthenticated and cookie-only calls to /mcp are rejected with 401
        const noAuth: McpRpcAnswer = await postMcp(server.baseUrl, {
            jsonrpc: "2.0",
            id: 1,
            method: "ping",
        });
        assert.equal(noAuth.status, 401);

        const browser: TestBrowser = new TestBrowser(server.baseUrl);
        assert.equal((await browser.login("viewer", PASSWORD)).status, 303);
        const cookieAttempt: Awaited<ReturnType<typeof browser.json>> = await browser.json("POST", "/mcp", {
            jsonrpc: "2.0",
            id: 1,
            method: "ping",
        });
        assert.equal(cookieAttempt.status, 401);

        // stateless Streamable HTTP returns 405 on GET and DELETE
        const getResponse: Response = await fetch(`${server.baseUrl}/mcp`, {
            method: "GET",
            headers: { authorization: `Bearer ${viewerKey}` },
        });
        assert.equal(getResponse.status, 405);
        assert.equal(getResponse.headers.get("allow"), "POST");

        const deleteResponse: Response = await fetch(`${server.baseUrl}/mcp`, {
            method: "DELETE",
            headers: { authorization: `Bearer ${viewerKey}` },
        });
        assert.equal(deleteResponse.status, 405);

        // malformed raw JSON returns a JSON-RPC -32700 parse error
        const brokenJsonResponse: Response = await fetch(`${server.baseUrl}/mcp`, {
            method: "POST",
            headers: {
                authorization: `Bearer ${viewerKey}`,
                "content-type": "application/json",
            },
            body: "{not-json",
        });
        assert.equal(brokenJsonResponse.status, 400);
        const brokenJsonBody: { error: { code: number } } = await brokenJsonResponse.json() as {
            error: { code: number };
        };
        assert.equal(brokenJsonBody.error.code, -32700);

        // initialize negotiates supported versions and falls back cleanly for unknown versions
        const initialized: McpRpcAnswer = await postMcp(
            server.baseUrl,
            {
                jsonrpc: "2.0",
                id: "init-1",
                method: "initialize",
                params: {
                    protocolVersion: "2025-06-18",
                    capabilities: {},
                    clientInfo: {
                        name: "test-client",
                        version: "1.0.0",
                    },
                },
            },
            viewerKey,
        );
        assert.equal(initialized.status, 200);
        const initResult: { protocolVersion: string; serverInfo: { name: string } } = initialized.body?.result as {
            protocolVersion: string;
            serverInfo: { name: string };
        };
        assert.equal(initResult.protocolVersion, "2025-06-18");
        assert.equal(initResult.serverInfo.name, "yarddog-server");

        // notifications without an id receive 202 Accepted with an empty body
        const notification: McpRpcAnswer = await postMcp(
            server.baseUrl,
            {
                jsonrpc: "2.0",
                method: "notifications/initialized",
            },
            viewerKey,
        );
        assert.equal(notification.status, 202);
        assert.equal(notification.body, null);

        // batch requests filter out notifications and also work on /api/mcp
        const batchResponse: Response = await fetch(`${server.baseUrl}/api/mcp`, {
            method: "POST",
            headers: {
                authorization: `Bearer ${viewerKey}`,
                "content-type": "application/json",
            },
            body: JSON.stringify([
                {
                    jsonrpc: "2.0",
                    method: "notifications/initialized",
                },
                {
                    jsonrpc: "2.0",
                    id: 7,
                    method: "ping",
                },
            ]),
        });
        assert.equal(batchResponse.status, 200);
        assert.deepEqual(await batchResponse.json(), [
            {
                jsonrpc: "2.0",
                id: 7,
                result: {},
            },
        ]);

        // unknown JSON-RPC method returns -32601 and unknown tool returns -32602
        const unknownMethod: McpRpcAnswer = await postMcp(
            server.baseUrl,
            {
                jsonrpc: "2.0",
                id: 8,
                method: "resources/list",
            },
            viewerKey,
        );
        assert.equal(unknownMethod.body?.error?.code, -32601);

        const unknownTool: McpRpcAnswer = await postMcp(
            server.baseUrl,
            {
                jsonrpc: "2.0",
                id: 9,
                method: "tools/call",
                params: { name: "drop_database" },
            },
            viewerKey,
        );
        assert.equal(unknownTool.body?.error?.code, -32602);
    }
    finally {
        await server.stop();
    }
});

test("MCP tools inspect configuration, enforce RBAC, create releases, deploy, and read step logs", async () => {
    const credentialsDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-mcp-creds-"));
    await fs.writeFile(path.join(credentialsDirectory, "fixture-token.json"), JSON.stringify({ value: "secret-1234" }));
    await fs.writeFile(
        path.join(credentialsDirectory, "artifacts.json"),
        JSON.stringify({
            userName: "user",
            password: "password-5678",
        }),
    );

    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {},
        "127.0.0.1",
        null,
        null,
        credentialsDirectory,
    );

    try {
        // stub version listing and install an in-memory runnable target executor so deployments run fast without SSH
        const repository: PackageRepository | undefined = server.deployServer.packageRepositories.all()[0];
        if (repository === undefined) {
            throw new Error("Fixture configuration is missing a package repository.");
        }
        repository.packageVersions = async (): Promise<string[]> => ["1.0.0", "1.2.0"];

        const devEnvironment: ReturnType<typeof server.deployServer.environments.getByName> =
            server.deployServer.environments.getByName("Dev");
        const runnableTarget: McpTestTarget = new McpTestTarget();
        (devEnvironment as unknown as { targets: McpTestTarget[] }).targets = [runnableTarget];

        const runner: ProcessRunner = server.deployServer.automationServer.processRunner;
        runner.executors.register(RunnableTarget.TYPE, new RunnableTargetExecutor());

        await authServersModule.createLocalUser(server, "assistant", ["global-viewers"], PASSWORD);
        const apiKey: string = await authServersModule.createApiKey(server, "assistant");

        // tools/list returns all 18 tools
        const toolsListAnswer: McpRpcAnswer = await postMcp(
            server.baseUrl,
            {
                jsonrpc: "2.0",
                id: 1,
                method: "tools/list",
            },
            apiKey,
        );
        const tools: Array<{ name: string }> = (toolsListAnswer.body?.result as { tools: Array<{ name: string }> })
            .tools;
        assert.equal(tools.length, 18);

        // read tools inspect projects, environments, targets, pipelines, processes, and package versions
        const projectsResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "list_projects",
        );
        const projectsJson: { projects: Array<{ id: string; name: string }> } = JSON.parse(
            projectsResult.content[0]?.text ?? "{}",
        ) as { projects: Array<{ id: string; name: string }> };
        assert.equal(projectsJson.projects[0]?.id, fixtureIdsModule.FIXTURE_PROJECT_ID);

        const projectByName: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "get_project",
            { name: projectsJson.projects[0]?.name ?? "" },
        );
        assert.equal(projectByName.isError, undefined);

        const environmentsResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "list_environments",
        );
        assert.equal(environmentsResult.isError, undefined);
        assert.doesNotMatch(environmentsResult.content[0]?.text ?? "", /secret-1234/);

        assert.equal((await callMcpTool(server.baseUrl, apiKey, "list_targets")).isError, undefined);
        assert.equal((await callMcpTool(server.baseUrl, apiKey, "list_pipelines")).isError, undefined);
        assert.equal((await callMcpTool(server.baseUrl, apiKey, "list_processes")).isError, undefined);

        const reposResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "list_package_repositories",
        );
        const reposJson: {
            packageRepositories: Array<{ id: string; packages: Array<{ name: string }> }>;
        } = JSON.parse(reposResult.content[0]?.text ?? "{}") as {
            packageRepositories: Array<{ id: string; packages: Array<{ name: string }> }>;
        };
        const firstRepo: { id: string; packages: Array<{ name: string }> } | undefined =
            reposJson.packageRepositories[0];
        const versionsResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "list_package_versions",
            {
                repositoryId: firstRepo?.id ?? "",
                packageName: firstRepo?.packages[0]?.name ?? "",
            },
        );
        assert.equal(versionsResult.isError, undefined);
        assert.match(versionsResult.content[0]?.text ?? "", /"latest": "1\.2\.0"/);

        // viewer key cannot create a release: returns actionable tool error
        const forbiddenCreate: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "create_release",
            {
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                packageVersions: { app: "1.2.0" },
            },
        );
        assert.equal(forbiddenCreate.isError, true);
        assert.match(forbiddenCreate.content[0]?.text ?? "", /forbidden:/);

        // promote user to global-deployers; the same API key can now create a release and deploy it
        await server.deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            const user: UserRecord | null = await UserRecord.findByIssuerAndUsername(
                entityManager,
                AuthService.LOCAL,
                "assistant",
            );
            const roles: RoleRecord[] = await RoleRecord.listByNames(
                entityManager,
                ["global-viewers", "global-deployers"],
            );

            if (user !== null) {
                await UserRoleRecord.setUserRoles(entityManager, user, roles);
            }
        });

        const createdReleaseResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "create_release",
            {
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                packageVersions: { app: "1.2.0" },
                note: "Created over MCP",
            },
        );
        assert.equal(createdReleaseResult.isError, undefined, createdReleaseResult.content[0]?.text);
        const createdRelease: { id: string; version: string } = JSON.parse(
            createdReleaseResult.content[0]?.text ?? "{}",
        ) as { id: string; version: string };
        assert.equal(createdRelease.version, "1.2.0");

        const releaseDetailResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "get_release",
            { releaseId: createdRelease.id },
        );
        assert.equal(releaseDetailResult.isError, undefined);

        const releasesListResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "list_releases",
            {
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                limit: 5,
            },
        );
        assert.equal(releasesListResult.isError, undefined);

        // queue deployment to Dev over MCP and wait for the background worker to finish
        const deployedResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "deploy_release",
            {
                releaseId: createdRelease.id,
                environmentId: devEnvironment.id,
                note: "Deploy via MCP",
            },
        );
        assert.equal(deployedResult.isError, undefined, deployedResult.content[0]?.text);
        const queuedDeployment: { id: string; source: string } = JSON.parse(
            deployedResult.content[0]?.text ?? "{}",
        ) as { id: string; source: string };
        assert.equal(queuedDeployment.source, "mcp");

        await server.deployServer.worker.whenIdle();

        const finishedDeploymentResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "get_deployment",
            { deploymentId: queuedDeployment.id },
        );
        const finishedDeployment: { status: string; processRunId: string } = JSON.parse(
            finishedDeploymentResult.content[0]?.text ?? "{}",
        ) as { status: string; processRunId: string };
        assert.equal(finishedDeployment.status, "success");

        const listedDeploymentsResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "list_deployments",
            {
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                status: "success",
            },
        );
        assert.match(listedDeploymentsResult.content[0]?.text ?? "", new RegExp(queuedDeployment.id));

        const processRunResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "get_process_run",
            { runId: finishedDeployment.processRunId },
        );
        const processRun: { steps: Array<{ stepId: string }> } = JSON.parse(
            processRunResult.content[0]?.text ?? "{}",
        ) as { steps: Array<{ stepId: string }> };
        const firstStepId: string = processRun.steps[0]?.stepId ?? "";
        assert.notEqual(firstStepId, "");

        const stdoutResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "get_step_output",
            {
                runId: finishedDeployment.processRunId,
                stepId: firstStepId,
                stream: "stdout",
            },
        );
        assert.match(stdoutResult.content[0]?.text ?? "", /deploy step stdout ok/);

        const bothStreamsResult: Awaited<ReturnType<typeof callMcpTool>> = await callMcpTool(
            server.baseUrl,
            apiKey,
            "get_step_output",
            {
                runId: finishedDeployment.processRunId,
                stepId: firstStepId,
            },
        );
        assert.match(bothStreamsResult.content[0]?.text ?? "", /deploy step stderr trace/);
    }
    finally {
        await server.stop();
        await fs.rm(credentialsDirectory, {
            recursive: true,
            force: true,
        });
    }
});
