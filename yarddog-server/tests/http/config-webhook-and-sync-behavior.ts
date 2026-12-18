import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as childProcess from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as util from "node:util";
import type { EntityManager } from "@mikro-orm/core";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { Grant } from "@quantgebra/yarddog-runtime/authorization/Grant.ts";
import type { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import * as runProcessModule from "@quantgebra/yarddog-runtime/ssh/RunProcess.ts";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import { TestBrowser } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";
import type { Answer } from "@quantgebra/yarddog-server/tests/support/TestBrowser.ts";

const execFileAsync: (
    file: string,
    args: readonly string[],
    options: childProcess.ExecFileOptions,
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }> = util.promisify(childProcess.execFile);

const PASSWORD: string = "correct horse battery staple";
const ADMIN_ACTOR: Actor = new Actor("a1", "root", "Root", "local", ["administrators"], [new Grant("admin", null)]);
const SYNC_ACTION_SCRIPT_PATH: string = path.join(
    pathsModule.REPOSITORY_ROOT,
    ".github",
    "actions",
    "sync-config",
    "sync-config.mjs",
);

// =====================================================================================================================
// runs git inside a temporary folder with isolated author and config settings
async function git(folder: string, ...args: string[]): Promise<string> {
    const processResult: runProcessModule.ProcessResult = await runProcessModule.runProcess("git", args, {
        workingDirectory: folder,
        environment: {
            GIT_AUTHOR_NAME: "Tester",
            GIT_AUTHOR_EMAIL: "tester@example.test",
            GIT_COMMITTER_NAME: "Tester",
            GIT_COMMITTER_EMAIL: "tester@example.test",
            GIT_CONFIG_GLOBAL: "/dev/null",
        },
    });

    assert.equal(processResult.exitCode, 0, `git ${args.join(" ")}: ${processResult.stderr}`);

    return processResult.stdout.trim();
}

// =====================================================================================================================
// initializes a bare git remote and a working checkout seeded with one valid target definition on main
async function createLocalGitConfigRemote(root: string): Promise<{ remote: string; work: string; initialCommit: string }> {
    const remote: string = path.join(root, "remote.git");
    const work: string = path.join(root, "work");

    await fs.mkdir(remote, { recursive: true });
    await fs.mkdir(path.join(work, "targets"), { recursive: true });
    await git(remote, "init", "--bare", "--initial-branch=main");
    await git(work, "init", "--initial-branch=main");
    await git(work, "remote", "add", "origin", remote);

    await fs.writeFile(
        path.join(work, "targets", "alpha.target.json"),
        JSON.stringify({
            id: "a2000000-0000-4000-8000-000000000001",
            name: "alpha-host",
            type: "ssh",
            instance: {
                user: "deploy",
                host: "alpha.example",
            },
            workDirectory: path.join(root, "work-alpha"),
            tags: ["linux"],
        }),
    );
    await git(work, "add", ".");
    await git(work, "commit", "-m", "Initial target alpha");
    await git(work, "push", "-u", "origin", "main");

    const initialCommit: string = await git(work, "rev-parse", "HEAD");

    return {
        remote,
        work,
        initialCommit,
    };
}

// =====================================================================================================================
// signs a raw JSON string the same way GitHub Webhooks compute X-Hub-Signature-256
function signGitHubPayload(secret: string, bodyText: string): string {
    const digest: string = crypto.createHmac("sha256", secret).update(bodyText, "utf8").digest("hex");

    return `sha256=${digest}`;
}

test("Git config repositories expose rotatable webhook secrets, verify GitHub HMAC & Bearer triggers, enforce sync-config RBAC, and fail CI on broken config", async () => {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "yd-config-webhook-test-"));
    const gitDirectory: string = path.join(root, "server-git");
    const gitRepo: { remote: string; work: string; initialCommit: string } = await createLocalGitConfigRemote(root);
    const server: AuthenticatedServer = await authServersModule.startAuthenticatedServer(
        {},
        "127.0.0.1",
        null,
        gitDirectory,
        null,
    );

    try {
        await authServersModule.createLocalUser(server, "admin", ["administrators"], PASSWORD);
        await authServersModule.createLocalUser(server, "viewer", ["global-viewers"], PASSWORD);

        // add the git config repository and wait for the background worker to finish loading it
        await server.deployServer.entityManager.transactional((entityManager: EntityManager) =>
            server.deployServer.configRepositoryService.requestAdd(
                entityManager,
                ADMIN_ACTOR,
                {
                    name: "deploy-config",
                    type: "git",
                    location: gitRepo.remote,
                    ref: "main",
                    credential: "none",
                    pollMinutes: 0,
                },
            ),
        );
        await server.deployServer.worker.whenIdle();

        const records: ConfigRepositoryRecord[] = await server.deployServer.entityManager.transactional(
            (entityManager: EntityManager) => server.deployServer.configRepositoryService.list(entityManager),
        );
        const repoRecord: ConfigRepositoryRecord | undefined = records.find((item) => item.name === "deploy-config");

        assert.ok(repoRecord !== undefined);
        assert.equal(repoRecord.commit, gitRepo.initialCommit);
        assert.equal(server.deployServer.automationServer.targets.hasByName("alpha-host"), true);

        const initialSecret: string | null = await server.deployServer.configRepositoryService.readWebhookSecret(
            repoRecord,
        );
        assert.ok(initialSecret !== null && initialSecret.startsWith("whsec_"));

        // admin UI on /config/:id displays the webhook URL and secret, and rotating invalidates the previous secret
        const adminBrowser: TestBrowser = new TestBrowser(server.baseUrl);
        assert.equal((await adminBrowser.login("admin", PASSWORD)).status, 303);

        const detailPage: Answer = await adminBrowser.get(`/config/${repoRecord.id}`);
        assert.equal(detailPage.status, 200);
        assert.ok(detailPage.text.includes(initialSecret));
        assert.ok(detailPage.text.includes(`/api/webhooks/config-repositories/${repoRecord.id}`));

        const csrfToken: string = await adminBrowser.csrfToken(`/config/${repoRecord.id}`);
        const rotatedPage: Answer = await adminBrowser.post(
            `/config/${repoRecord.id}/rotate-webhook-secret`,
            { _csrf: csrfToken },
        );
        assert.equal(rotatedPage.status, 200);
        assert.match(rotatedPage.text, /new webhook secret was generated/);

        const activeSecret: string | null = await server.deployServer.configRepositoryService.readWebhookSecret(
            repoRecord,
        );
        assert.ok(activeSecret !== null && activeSecret !== initialSecret);

        // unauthenticated or old-secret webhook deliveries are rejected with 401
        const missingAuthResp: Response = await fetch(
            `${server.baseUrl}/api/webhooks/config-repositories/${repoRecord.id}`,
            { method: "POST" },
        );
        assert.equal(missingAuthResp.status, 401);

        const oldSecretResp: Response = await fetch(
            `${server.baseUrl}/api/webhooks/config-repositories/${repoRecord.id}`,
            {
                method: "POST",
                headers: { Authorization: `Bearer ${initialSecret}` },
            },
        );
        assert.equal(oldSecretResp.status, 401);

        // GitHub ping event signed with X-Hub-Signature-256 answers 200 pong
        const pingBody: string = JSON.stringify({ zen: "Keep it logically awesome." });
        const pingResp: Response = await fetch(
            `${server.baseUrl}/api/webhooks/config-repositories/${repoRecord.id}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-GitHub-Event": "ping",
                    "X-Hub-Signature-256": signGitHubPayload(activeSecret, pingBody),
                },
                body: pingBody,
            },
        );
        assert.equal(pingResp.status, 200);
        assert.equal(((await pingResp.json()) as { status: string }).status, "pong");

        // GitHub push to an unrelated branch is ignored without queueing a sync
        const otherBranchBody: string = JSON.stringify({
            ref: "refs/heads/feature-experiment",
            after: "1111111111111111111111111111111111111111",
        });
        const ignoredResp: Response = await fetch(
            `${server.baseUrl}/api/webhooks/config-repositories/${repoRecord.id}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-GitHub-Event": "push",
                    "X-Hub-Signature-256": signGitHubPayload(activeSecret, otherBranchBody),
                },
                body: otherBranchBody,
            },
        );
        const ignoredJson: { status: string; reason: string } =
            await ignoredResp.json() as { status: string; reason: string };
        assert.equal(ignoredResp.status, 200);
        assert.equal(ignoredJson.status, "ignored");
        assert.equal(ignoredJson.reason, "ref_mismatch");

        // push a second target to main and deliver a signed GitHub push webhook -> YardDog reloads the new target
        await fs.writeFile(
            path.join(gitRepo.work, "targets", "beta.target.json"),
            JSON.stringify({
                id: "a2000000-0000-4000-8000-000000000002",
                name: "beta-host",
                type: "ssh",
                instance: {
                    user: "deploy",
                    host: "beta.example",
                },
                workDirectory: path.join(root, "work-beta"),
                tags: ["linux"],
            }),
        );
        await git(gitRepo.work, "add", ".");
        await git(gitRepo.work, "commit", "-m", "Add beta target");
        await git(gitRepo.work, "push", "origin", "main");
        const secondCommit: string = await git(gitRepo.work, "rev-parse", "HEAD");

        const pushBody: string = JSON.stringify({
            ref: "refs/heads/main",
            after: secondCommit,
        });
        const pushResp: Response = await fetch(
            `${server.baseUrl}/api/webhooks/config-repositories/${repoRecord.id}?wait=true`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-GitHub-Event": "push",
                    "X-Hub-Signature-256": signGitHubPayload(activeSecret, pushBody),
                },
                body: pushBody,
            },
        );
        const pushJson: { status: string; commit: string } =
            await pushResp.json() as { status: string; commit: string };

        assert.equal(pushResp.status, 200);
        assert.equal(pushJson.status, "synced");
        assert.equal(pushJson.commit, secondCommit);
        assert.equal(server.deployServer.automationServer.targets.hasByName("beta-host"), true);

        // run the sync-config GitHub Action script with webhook-secret on a third valid commit
        await fs.writeFile(
            path.join(gitRepo.work, "targets", "gamma.target.json"),
            JSON.stringify({
                id: "a2000000-0000-4000-8000-000000000003",
                name: "gamma-host",
                type: "ssh",
                instance: {
                    user: "deploy",
                    host: "gamma.example",
                },
                workDirectory: path.join(root, "work-gamma"),
                tags: ["linux"],
            }),
        );
        await git(gitRepo.work, "add", ".");
        await git(gitRepo.work, "commit", "-m", "Add gamma target");
        await git(gitRepo.work, "push", "origin", "main");
        const thirdCommit: string = await git(gitRepo.work, "rev-parse", "HEAD");

        const outputPath: string = path.join(root, "github_output.txt");
        const summaryPath: string = path.join(root, "github_summary.md");
        await fs.writeFile(outputPath, "");
        await fs.writeFile(summaryPath, "");

        await execFileAsync(process.execPath, [SYNC_ACTION_SCRIPT_PATH], {
            env: {
                ...process.env,
                INPUT_YARDDOG_URL: server.baseUrl,
                INPUT_REPOSITORY: "deploy-config",
                INPUT_WEBHOOK_SECRET: activeSecret,
                INPUT_WAIT: "true",
                GITHUB_OUTPUT: outputPath,
                GITHUB_STEP_SUMMARY: summaryPath,
            },
        });

        const outputsText: string = await fs.readFile(outputPath, "utf8");
        assert.match(outputsText, /status=synced/);
        assert.ok(outputsText.includes(`commit=${thirdCommit}`));
        assert.equal(server.deployServer.automationServer.targets.hasByName("gamma-host"), true);

        // push a broken JSON config file: ?wait=true returns 422, sync-config action fails CI, and gamma-host stays live
        await fs.writeFile(path.join(gitRepo.work, "targets", "broken.target.json"), "{ invalid json");
        await git(gitRepo.work, "add", ".");
        await git(gitRepo.work, "commit", "-m", "Broken target JSON");
        await git(gitRepo.work, "push", "origin", "main");

        await assert.rejects(
            execFileAsync(process.execPath, [SYNC_ACTION_SCRIPT_PATH], {
                env: {
                    ...process.env,
                    INPUT_YARDDOG_URL: server.baseUrl,
                    INPUT_REPOSITORY: "deploy-config",
                    INPUT_WEBHOOK_SECRET: activeSecret,
                    INPUT_WAIT: "true",
                    GITHUB_OUTPUT: outputPath,
                    GITHUB_STEP_SUMMARY: summaryPath,
                },
            }),
        );
        assert.equal(server.deployServer.automationServer.targets.hasByName("gamma-host"), true);

        // repair the repository and verify authenticated REST & MCP sync-config RBAC enforcement
        await fs.rm(path.join(gitRepo.work, "targets", "broken.target.json"));
        await git(gitRepo.work, "add", "-A");
        await git(gitRepo.work, "commit", "-m", "Remove broken target");
        await git(gitRepo.work, "push", "origin", "main");
        const repairedCommit: string = await git(gitRepo.work, "rev-parse", "HEAD");

        await authServersModule.createLocalUser(server, "repo-bot", ["repository:deploy-config"], PASSWORD);
        const viewerKey: string = await authServersModule.createApiKey(server, "viewer");
        const repoBotKey: string = await authServersModule.createApiKey(server, "repo-bot");

        const forbiddenSyncResp: Response = await fetch(
            `${server.baseUrl}/api/config-repositories/deploy-config/sync?wait=true`,
            {
                method: "POST",
                headers: { Authorization: `Bearer ${viewerKey}` },
            },
        );
        assert.equal(forbiddenSyncResp.status, 403);

        const authorizedSyncResp: Response = await fetch(
            `${server.baseUrl}/api/config-repositories/deploy-config/sync?wait=true`,
            {
                method: "POST",
                headers: { Authorization: `Bearer ${repoBotKey}` },
            },
        );
        const authorizedSyncJson: { status: string; commit: string } =
            await authorizedSyncResp.json() as { status: string; commit: string };

        assert.equal(authorizedSyncResp.status, 200);
        assert.equal(authorizedSyncJson.status, "synced");
        assert.equal(authorizedSyncJson.commit, repairedCommit);

        // MCP list_config_repositories and sync_config_repository also work for repo-bot and reject viewer
        const mcpForbiddenResp: Response = await fetch(`${server.baseUrl}/mcp`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${viewerKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                    name: "sync_config_repository",
                    arguments: { repository: "deploy-config" },
                },
            }),
        });
        const mcpForbiddenJson: { result: { isError?: boolean } } =
            await mcpForbiddenResp.json() as { result: { isError?: boolean } };
        assert.equal(mcpForbiddenJson.result.isError, true);

        const mcpSyncResp: Response = await fetch(`${server.baseUrl}/mcp`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${repoBotKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 2,
                method: "tools/call",
                params: {
                    name: "sync_config_repository",
                    arguments: { repository: "deploy-config" },
                },
            }),
        });
        const mcpSyncJson: { result: { isError?: boolean; content: Array<{ text: string }> } } =
            await mcpSyncResp.json() as { result: { isError?: boolean; content: Array<{ text: string }> } };
        assert.equal(mcpSyncJson.result.isError, undefined);
        assert.ok((mcpSyncJson.result.content[0]?.text ?? "").includes(repairedCommit));
    }
    finally {
        await server.stop();
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
});
