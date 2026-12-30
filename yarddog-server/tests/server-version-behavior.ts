import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";
import { afterEach, beforeEach, describe, it } from "vitest";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import { ServerVersion } from "@quantgebra/yarddog-server/server/ServerVersion.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import * as authServersModule from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";
import type { AuthenticatedServer } from "@quantgebra/yarddog-server/tests/support/AuthServers.ts";

const PLUGINS_DIRECTORY: string = url.fileURLToPath(new URL("../../yarddog-plugins/src", import.meta.url));
const UI_DIRECTORY: string = url.fileURLToPath(new URL("../ui", import.meta.url));

let root: string;

beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-server-version-"));
});

afterEach(async () => {
    await fs.rm(
        root,
        {
            recursive: true,
            force: true,
        },
    );
});

describe("ServerVersion", () => {
    it("reads stamped version, commit, and build timestamp from build-info.json", async () => {
        const buildInfoPath: string = path.join(root, "build-info.json");
        const packageJsonPath: string = path.join(root, "package.json");
        const fullCommit: string = "b7eb5e24e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";

        await fs.writeFile(
            buildInfoPath,
            JSON.stringify({
                version: "1.0.0-142-b7eb5e2",
                commit: fullCommit,
                builtAt: "2026-12-16T19:30:00Z",
            }),
            "utf8",
        );

        const serverVersion: ServerVersion = ServerVersion.load(buildInfoPath, packageJsonPath);

        assert.equal(serverVersion.version, "1.0.0-142-b7eb5e2");
        assert.equal(serverVersion.commit, fullCommit);
        assert.equal(serverVersion.shortCommit(), "b7eb5e2");
        assert.equal(serverVersion.builtAt, "2026-12-16T19:30:00Z");
        assert.equal(serverVersion.displayVersion(), "v1.0.0-142-b7eb5e2");
        assert.equal(serverVersion.tooltipText(), `Commit ${fullCommit} · Built 2026-12-16T19:30:00Z`);
    });

    it("falls back to <package.json version>-dev when build-info.json is absent", async () => {
        const missingBuildInfoPath: string = path.join(root, "missing-build-info.json");
        const packageJsonPath: string = path.join(root, "package.json");

        await fs.writeFile(
            packageJsonPath,
            JSON.stringify({
                name: "@quantgebra/yarddog-server",
                version: "1.2.3",
            }),
            "utf8",
        );

        const serverVersion: ServerVersion = ServerVersion.load(missingBuildInfoPath, packageJsonPath);

        assert.equal(serverVersion.version, "1.2.3-dev");
        assert.equal(serverVersion.commit, null);
        assert.equal(serverVersion.shortCommit(), null);
        assert.equal(serverVersion.builtAt, null);
        assert.equal(serverVersion.displayVersion(), "v1.2.3-dev");
        assert.equal(serverVersion.tooltipText(), "Local development build");
    });

    it("rejects malformed JSON or an empty version in build-info.json", async () => {
        const buildInfoPath: string = path.join(root, "build-info.json");
        const packageJsonPath: string = path.join(root, "package.json");

        await fs.writeFile(buildInfoPath, "{not-json", "utf8");
        assert.throws(() => ServerVersion.load(buildInfoPath, packageJsonPath), /invalid_server_version_json/);

        await fs.writeFile(
            buildInfoPath,
            JSON.stringify({
                version: "   ",
                commit: null,
                builtAt: null,
            }),
            "utf8",
        );
        assert.throws(() => ServerVersion.load(buildInfoPath, packageJsonPath), /invalid_server_version/);
    });

    it("exposes stamped build metadata on /api/health, /mcp initialize, and Web UI brand headers", async () => {
        const fullCommit: string = "b7eb5e24e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";
        const serverVersion: ServerVersion = new ServerVersion(
            "1.0.0-142-b7eb5e2",
            fullCommit,
            "2026-12-16T19:30:00Z",
        );
        const deployConfig: DeployServerConfig = new DeployServerConfig(
            PLUGINS_DIRECTORY,
            new ConfigRepositories([]),
            ":memory:",
        );
        const deployServer: DeployServer = await DeployServer.create(deployConfig);
        const httpConfig: HttpServerConfig = new HttpServerConfig(
            "127.0.0.1",
            0,
            UI_DIRECTORY,
            HttpServerConfig.DEFAULT_SKILLS_DIRECTORY,
            serverVersion,
        );
        const httpServer: HttpServer = new HttpServer(deployServer, httpConfig);

        await httpServer.start();

        try {
            const baseUrl: string = `http://127.0.0.1:${httpServer.listeningPort()}`;
            const healthResponse: Response = await fetch(`${baseUrl}/api/health`);

            assert.equal(healthResponse.status, 200);
            assert.deepEqual(await healthResponse.json(), {
                status: "ok",
                version: "1.0.0-142-b7eb5e2",
                commit: "b7eb5e2",
                builtAt: "2026-12-16T19:30:00Z",
            });

            const mcpResponse: Response = await fetch(
                `${baseUrl}/mcp`,
                {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                        jsonrpc: "2.0",
                        id: 1,
                        method: "initialize",
                        params: { protocolVersion: "2025-03-26" },
                    }),
                },
            );
            const mcpBody: { result: { serverInfo: { name: string; version: string } } } =
                await mcpResponse.json() as { result: { serverInfo: { name: string; version: string } } };

            assert.equal(mcpResponse.status, 200);
            assert.deepEqual(mcpBody.result.serverInfo, {
                name: "yarddog-server",
                version: "1.0.0-142-b7eb5e2",
            });

            const expectedSubtitle: string =
                `<span class="brand-sub" title="Commit ${fullCommit} · Built 2026-12-16T19:30:00Z">`
                + "v1.0.0-142-b7eb5e2</span>";
            const deploymentsResponse: Response = await fetch(`${baseUrl}/deployments`);
            const deploymentsHtml: string = await deploymentsResponse.text();

            assert.equal(deploymentsResponse.status, 200);
            assert.equal(deploymentsHtml.includes(expectedSubtitle), true);
        }
        finally {
            await httpServer.stop();
            await deployServer.close();
        }

        const authenticatedServer: AuthenticatedServer = await authServersModule.startAuthenticatedServer({});

        try {
            const loginResponse: Response = await fetch(`${authenticatedServer.baseUrl}/login`);
            const loginHtml: string = await loginResponse.text();
            const expectedDevSubtitle: string =
                "<span class=\"brand-sub\" title=\"Local development build\">v0.2.0-dev</span>";

            assert.equal(loginResponse.status, 200);
            assert.equal(loginHtml.includes(expectedDevSubtitle), true);
        }
        finally {
            await authenticatedServer.stop();
        }
    });
});
