import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as childProcess from "node:child_process";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as util from "node:util";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import type { ReleaseResponse } from "@quantgebra/yarddog-server/api/ReleasesResource.ts";

const execFileAsync: (
    file: string,
    args: readonly string[],
    options: childProcess.ExecFileOptions,
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }> = util.promisify(childProcess.execFile);

const PLUGINS_DIRECTORY: string = path.join(pathsModule.REPOSITORY_ROOT, "yarddog-plugins", "src");
const UI_DIRECTORY: string = path.join(pathsModule.REPOSITORY_ROOT, "yarddog-server", "ui");
const ACTION_SCRIPT_PATH: string = path.join(
    pathsModule.REPOSITORY_ROOT,
    ".github",
    "actions",
    "create-release",
    "create-release.mjs",
);

// =====================================================================================================================
// starts a fake local OCI v2 registry serving clean version tags and Docker-Content-Digest headers
async function startFakeOciRegistry(
    digestsByTag: Map<string, string>,
): Promise<{ url: string; close: () => Promise<void> }> {
    const server: http.Server = http.createServer((request, response) => {
        if (request.url === "/v2/quantgebra/packrat/tags/list") {
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({
                name: "quantgebra/packrat",
                tags: [
                    "latest",
                    "main",
                    "1.0",
                    "sha-e3f20d6",
                    ...digestsByTag.keys(),
                ],
            }));
        }
        else if (request.url?.startsWith("/v2/quantgebra/packrat/manifests/") === true) {
            const tag: string = request.url.slice("/v2/quantgebra/packrat/manifests/".length);
            const digest: string | undefined = digestsByTag.get(tag);

            if (digest !== undefined) {
                response.writeHead(200, {
                    "Content-Type": "application/vnd.oci.image.manifest.v1+json",
                    "Docker-Content-Digest": digest,
                });
                response.end(request.method === "HEAD" ? "" : "{}");
            }
            else {
                response.writeHead(404);
                response.end();
            }
        }
        else {
            response.writeHead(404);
            response.end();
        }
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    const port: number = (server.address() as AddressInfo).port;
    const result: { url: string; close: () => Promise<void> } = {
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };

    return result;
}

// =====================================================================================================================
// writes a minimal valid YardDog config directory using OciPackageRepositoryPlugin and OciComposeStepPlugin
async function writeOciConfigDirectory(root: string, registryUrl: string): Promise<string> {
    const configDir: string = path.join(root, "config");

    await fs.mkdir(path.join(configDir, "targets"), { recursive: true });
    await fs.mkdir(path.join(configDir, "environments"), { recursive: true });
    await fs.mkdir(path.join(configDir, "package-repositories"), { recursive: true });
    await fs.mkdir(path.join(configDir, "pipelines"), { recursive: true });
    await fs.mkdir(path.join(configDir, "projects", "packrat", "processes", "compose"), { recursive: true });

    await fs.writeFile(
        path.join(configDir, "targets", "docker-1.target.json"),
        JSON.stringify({
            id: "a1000000-0000-4000-8000-000000000001",
            name: "docker-1",
            type: "ssh",
            instance: {
                user: "deploy",
                host: "docker-1.example",
            },
            workDirectory: path.join(root, "work"),
            tags: ["docker"],
        }),
    );
    await fs.writeFile(
        path.join(configDir, "environments", "dev.environment.json"),
        JSON.stringify({
            id: "e1000000-0000-4000-8000-000000000001",
            name: "Dev.Env",
            targets: ["docker-1"],
        }),
    );
    await fs.writeFile(
        path.join(configDir, "package-repositories", "ghcr.package-repository.json"),
        JSON.stringify({
            id: "d1000000-0000-4000-8000-000000000001",
            name: "ghcr",
            plugin: "quantgebra.package-repository.oci.OciPackageRepositoryPlugin",
            instance: {
                url: registryUrl,
                tagPattern: "^v?[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z._-]+)?$",
            },
        }),
    );
    await fs.writeFile(
        path.join(configDir, "pipelines", "standard.pipeline.json"),
        JSON.stringify({
            id: "c1000000-0000-4000-8000-000000000001",
            name: "standard",
            stages: [{ stage: "development" }],
        }),
    );
    await fs.writeFile(
        path.join(configDir, "projects", "packrat", "processes", "compose", "compose.yaml"),
        "services:\n  app:\n    image: ${DEPLOYMENT_IMAGE:?required}\n",
    );
    await fs.writeFile(
        path.join(configDir, "projects", "packrat", "processes", "deploy.process.json"),
        JSON.stringify({
            id: "f1000000-0000-4000-8000-000000000001",
            name: "Deploy PackRat",
            steps: [
                {
                    name: "Compose up",
                    targets: { allOf: ["docker"], anyOf: [], noneOf: [] },
                    plugin: "quantgebra.step.oci-compose.OciComposeStepPlugin",
                    instance: {
                        package: "app",
                        composePath: "compose/compose.yaml",
                        projectName: "packrat_dev",
                    },
                },
            ],
        }),
    );
    await fs.writeFile(
        path.join(configDir, "projects", "packrat", "packrat.project.json"),
        JSON.stringify({
            id: "b1000000-0000-4000-8000-000000000001",
            name: "PackRat to Docker",
            packages: {
                app: {
                    name: "quantgebra/packrat",
                    packageRepository: "ghcr",
                },
            },
            processes: {
                deploy: "Deploy PackRat",
            },
            pipeline: "standard",
            stages: {
                development: "Dev.Env",
            },
        }),
    );

    return configDir;
}

test("OCI tagPattern surfaces clean version tags, UI auto-resolves digests, and GitHub Action registers digest-pinned releases", async () => {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "yd-oci-gha-test-"));
    const digest42: string = `sha256:${"4242abcd".repeat(8)}`;
    const digest43: string = `sha256:${"4343ef01".repeat(8)}`;
    const registry: { url: string; close: () => Promise<void> } = await startFakeOciRegistry(
        new Map([
            ["1.0.0-42-e3f20d6", digest42],
            ["1.0.0-43-99aabb1", digest43],
        ]),
    );

    try {
        const configDir: string = await writeOciConfigDirectory(root, registry.url);
        const deployServer: DeployServer = await DeployServer.create(
            new DeployServerConfig(
                PLUGINS_DIRECTORY,
                ConfigRepositories.fromDirectory(configDir),
                ":memory:",
            ),
        );
        assert.equal(deployServer.projects.all().length, 1);
        const httpServer: HttpServer = new HttpServer(
            deployServer,
            new HttpServerConfig("127.0.0.1", 0, UI_DIRECTORY),
        );

        await httpServer.start();
        const baseUrl: string = `http://127.0.0.1:${httpServer.listeningPort()}`;

        try {
            // 1. Package versions API filters out latest/main/1.0/sha-... and lists only clean version tags
            const versionsResp: Response = await fetch(
                `${baseUrl}/api/package-repositories/d1000000-0000-4000-8000-000000000001/packages/${encodeURIComponent("quantgebra/packrat")}/versions`,
            );
            const versionsJson: { versions: string[]; latest: string } =
                await versionsResp.json() as { versions: string[]; latest: string };

            assert.equal(versionsResp.status, 200);
            assert.deepEqual(versionsJson.versions, ["1.0.0-42-e3f20d6", "1.0.0-43-99aabb1"]);
            assert.equal(versionsJson.latest, "1.0.0-43-99aabb1");

            // 2. Creating a release without supplying a digest automatically resolves Docker-Content-Digest from OCI
            const autoResolvedResp: Response = await fetch(`${baseUrl}/api/releases`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    project: "PackRat to Docker",
                    packageVersions: { app: "1.0.0-42-e3f20d6" },
                }),
            });
            const autoResolved: ReleaseResponse = await autoResolvedResp.json() as ReleaseResponse;

            assert.equal(autoResolvedResp.status, 201);
            assert.equal(autoResolved.version, "1.0.0-42-e3f20d6");
            assert.deepEqual(autoResolved.packages, [
                {
                    alias: "app",
                    name: "quantgebra/packrat",
                    version: "1.0.0-42-e3f20d6",
                    digest: digest42,
                },
            ]);

            // UI renders clean version tag alongside shortened @sha256:... badge
            const releaseHtmlResp: Response = await fetch(`${baseUrl}/releases/${autoResolved.id}`);
            const releaseHtml: string = await releaseHtmlResp.text();

            assert.equal(releaseHtmlResp.status, 200);
            assert.match(releaseHtml, /1\.0\.0-42-e3f20d6/);
            assert.ok(releaseHtml.includes(digest42));

            // 3. Execute the composite GitHub Action runner script end-to-end with project name + bare digest + idempotency
            const outputPath: string = path.join(root, "github_output.txt");
            const summaryPath: string = path.join(root, "github_summary.md");
            await fs.writeFile(outputPath, "");
            await fs.writeFile(summaryPath, "");

            const actionEnv: NodeJS.ProcessEnv = {
                ...process.env,
                INPUT_YARDDOG_URL: baseUrl,
                INPUT_API_KEY: "yd_test_unauthenticated_server_accepts",
                INPUT_PROJECT: "PackRat to Docker",
                INPUT_PACKAGES: "app=1.0.0-43-99aabb1",
                INPUT_DIGESTS: digest43,
                INPUT_IGNORE_EXISTING: "true",
                GITHUB_REPOSITORY: "quantgebra/packrat",
                GITHUB_SHA: "99aabb11223344556677889900aabbccddeeff00",
                GITHUB_OUTPUT: outputPath,
                GITHUB_STEP_SUMMARY: summaryPath,
            };

            await execFileAsync(process.execPath, [ACTION_SCRIPT_PATH], { env: actionEnv });

            const outputsText: string = await fs.readFile(outputPath, "utf8");
            const summaryText: string = await fs.readFile(summaryPath, "utf8");

            assert.match(outputsText, /release_version=1\.0\.0-43-99aabb1/);
            assert.match(outputsText, /release_id=[0-9a-f-]{36}/);
            assert.ok(summaryText.includes(digest43));
            assert.ok(summaryText.includes("PackRat to Docker"));

            // Re-running the action with ignore-existing=true succeeds idempotently on HTTP 409
            await execFileAsync(process.execPath, [ACTION_SCRIPT_PATH], { env: actionEnv });
        }
        finally {
            await httpServer.stop();
            await deployServer.close();
        }
    }
    finally {
        await registry.close();
        await fs.rm(root, { recursive: true, force: true });
    }
});
