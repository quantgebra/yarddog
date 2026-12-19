import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { DeployServer } from "@quantgebra/yarddog-server/DeployServer.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const BROKEN_TARGET_ID: string = "15c5f6f5-f5e8-47b3-a000-41b4f564cc13";
const BROKEN_REPO_ID: string = "fc0fc2b4-984d-4327-a6b5-14da9ff11974";
const BROKEN_PROCESS_ID: string = "b82b7137-04a9-4a8e-9b48-112233445566";
const BROKEN_ENV_ID: string = "17ff95c5-0361-43ca-b40f-f521d1d246ef";
const BROKEN_PIPELINE_ID: string = "9d4b7c21-1f8e-4e92-b78c-998877665544";
const BROKEN_PROJECT_ID: string = "0271aad4-7645-459a-ac8e-59686fd8d71b";

const DELETED_PROJECT_ID: string = "77777777-6666-4555-8444-333333333333";
const DELETED_ENV_ID: string = "88888888-6666-4555-8444-222222222222";

// =====================================================================================================================
type JsonErrorBody = {
    error: string;
    message: string;
};

// =====================================================================================================================
type CreatedReleaseBody = {
    id: string;
};

// =====================================================================================================================
type ApiPostPayload = {
    project?: string;
    projectId?: string;
    version?: string;
    packageVersions?: Record<string, string>;
    releaseId?: string;
    environment?: string;
};

test(
    "startup with broken config files loads valid objects, renders broken ones in disabled error state, and preserves historical names",
    loadsValidObjectsAndShowsBrokenOnesInDisabledStateWithHistoricalNames,
);

// =====================================================================================================================
async function loadsValidObjectsAndShowsBrokenOnesInDisabledStateWithHistoricalNames(): Promise<void> {
    const tempDir: string = await fs.mkdtemp(path.join(os.tmpdir(), "yd-graceful-config-"));
    const configDir: string = path.join(tempDir, "config");
    const sqlitePath: string = path.join(tempDir, "yarddog.sqlite");

    try {
        await fs.cp(pathsModule.CONFIG_FIXTURES_DIRECTORY, configDir, { recursive: true });
        await addBrokenEntitiesToConfig(configDir);
        const brokenReleaseId: string = await seedPreUpgradeHistory(sqlitePath);

        const deployServer: DeployServer = await DeployServer.create(
            new DeployServerConfig(
                pathsModule.PLUGINS_DIRECTORY,
                ConfigRepositories.fromDirectory(configDir),
                sqlitePath,
            ),
        );

        try {
            // valid fixture entities still loaded cleanly despite sibling broken definitions
            assert.equal(deployServer.liveConfiguration.isPartial, true);
            assert.ok(deployServer.liveConfiguration.problems.length > 0);
            assert.deepEqual(deployServer.projects.all().map((project) => project.name), ["Fixture Project"]);
            assert.deepEqual(
                deployServer.automationServer.targets.all().map((target) => target.name),
                ["db-1", "web-1", "win-1"],
            );

            // broken entities of every kind were captured with their parsed names and error messages
            assert.deepEqual(
                deployServer.liveConfiguration.broken.targets.map((item) => item.name),
                ["local-development"],
            );
            assert.deepEqual(
                deployServer.liveConfiguration.broken.packageRepositories.map((item) => item.name),
                ["legacy-mobula-repo"],
            );
            assert.deepEqual(
                deployServer.liveConfiguration.broken.processes.map((item) => item.name),
                ["Deploy Yacht Charter Local"],
            );
            assert.deepEqual(
                deployServer.liveConfiguration.broken.environments.map((item) => item.name),
                ["local-dev-env"],
            );
            assert.deepEqual(
                deployServer.liveConfiguration.broken.pipelines.map((item) => item.name),
                ["cyclic-pipeline"],
            );
            assert.deepEqual(
                deployServer.liveConfiguration.broken.projects.map((item) => item.name),
                ["Yacht Charter Local"],
            );

            const uiDirectory: string = path.join(pathsModule.REPOSITORY_ROOT, "yarddog-server", "ui");
            const httpServer: HttpServer = new HttpServer(
                deployServer,
                new HttpServerConfig("127.0.0.1", 0, uiDirectory),
            );
            await httpServer.start();

            try {
                const baseUrl: string = `http://127.0.0.1:${httpServer.listeningPort()}`;
                await assertPagesRenderValidBrokenAndHistoricalNames(baseUrl);
                await assertApiReportsBrokenProjectAndEnvironmentConfigErrors(baseUrl, brokenReleaseId);
            }
            finally {
                await httpServer.stop();
            }
        }
        finally {
            await deployServer.close();
        }
    }
    finally {
        await fs.rm(
            tempDir,
            {
                recursive: true,
                force: true,
            },
        );
    }
}

// =====================================================================================================================
async function addBrokenEntitiesToConfig(configDir: string): Promise<void> {
    // 1. broken target using removed "local" target type
    await fs.writeFile(
        path.join(configDir, "targets", "local-development.target.json"),
        JSON.stringify({
            id: BROKEN_TARGET_ID,
            name: "local-development",
            type: "local",
            workDirectory: "yarddog-work/local-development",
            tags: ["local"],
        }),
    );

    // 2. broken package repository using an unrecognized plugin
    await fs.writeFile(
        path.join(configDir, "package-repositories", "legacy-mobula.package-repository.json"),
        JSON.stringify({
            id: BROKEN_REPO_ID,
            name: "legacy-mobula-repo",
            plugin: "quantgebra.package-repository.mobula.MobulaPackageRepositoryPlugin",
            instance: { url: "https://nuget.example/v3/index.json" },
        }),
    );

    // 3. broken process using an unrecognized step plugin
    await fs.writeFile(
        path.join(configDir, "processes", "legacy-mobula.process.json"),
        JSON.stringify({
            id: BROKEN_PROCESS_ID,
            name: "Deploy Yacht Charter Local",
            steps: [
                {
                    name: "Download legacy package",
                    plugin: "quantgebra.step.mobula.MobulaStepPlugin",
                },
            ],
        }),
    );

    // 4. broken environment referencing the broken target
    await fs.writeFile(
        path.join(configDir, "environments", "local-dev.environment.json"),
        JSON.stringify({
            id: BROKEN_ENV_ID,
            name: "local-dev-env",
            targets: ["local-development"],
        }),
    );

    // 5. broken pipeline with a stage cycle
    await fs.writeFile(
        path.join(configDir, "pipelines", "cyclic.pipeline.json"),
        JSON.stringify({
            id: BROKEN_PIPELINE_ID,
            name: "cyclic-pipeline",
            stages: [
                {
                    stage: "alpha",
                    after: ["beta"],
                },
                {
                    stage: "beta",
                    after: ["alpha"],
                },
            ],
        }),
    );

    // 6. broken project referencing the broken package repository, process, and environment
    const brokenProjectDir: string = path.join(configDir, "projects", "yacht-charter");
    await fs.mkdir(brokenProjectDir, { recursive: true });
    await fs.writeFile(
        path.join(brokenProjectDir, "yacht-charter.project.json"),
        JSON.stringify({
            id: BROKEN_PROJECT_ID,
            name: "Yacht Charter Local",
            packages: {
                app: {
                    name: "YachtCharter.App",
                    packageRepository: "legacy-mobula-repo",
                },
            },
            processes: {
                deploy: "Deploy Yacht Charter Local",
            },
            pipeline: "standard",
            stages: {
                dev: "local-dev-env",
                staging: "Staging",
                prod: "Prod",
            },
        }),
    );
}

// =====================================================================================================================
async function seedPreUpgradeHistory(sqlitePath: string): Promise<string> {
    const result: string = crypto.randomUUID();
    const database: Database = await Database.open(sqlitePath);

    try {
        await database.entityManager().fork().transactional(async (em: EntityManager): Promise<void> => {
            // seed pre-upgrade rows (projectName = "", environmentName = "") for the broken project
            const brokenDeploymentId: string = crypto.randomUUID();

            ReleaseRecord.create(
                em,
                {
                    id: result,
                    projectId: BROKEN_PROJECT_ID,
                    version: "0.1.0-150-64ca6a4",
                    createdAt: new Date("2026-12-18T10:00:00.000Z"),
                    createdBy: "u-1",
                    createdByName: "Operator",
                    note: null,
                    configHash: "",
                    packages: [
                        {
                            alias: "app",
                            packageName: "YachtCharter.App",
                            packageRepositoryId: BROKEN_REPO_ID,
                            packageVersion: "0.1.0-150",
                        },
                    ],
                },
            );

            const brokenDeployment: DeploymentRecord = DeploymentRecord.create(
                em,
                {
                    id: brokenDeploymentId,
                    releaseId: result,
                    processRunId: "run-broken-1",
                    projectId: BROKEN_PROJECT_ID,
                    environmentId: BROKEN_ENV_ID,
                    stage: "development",
                    source: "api",
                    requestedBy: "u-1",
                    requestedByName: "Operator",
                    requestedAt: new Date("2026-12-18T10:05:00.000Z"),
                },
            );
            brokenDeployment.succeed(new Date("2026-12-18T10:05:10.000Z"));

            // also seed a historical deployment for a completely deleted project whose JSON only lives in a snapshot
            const snapshotProjectBytes: Buffer = Buffer.from(
                JSON.stringify({
                    id: DELETED_PROJECT_ID,
                    name: "Retired Analytics",
                    stages: {
                        production: "retired-prod-env",
                    },
                }),
                "utf8",
            );
            const blobSha: string = crypto.createHash("sha256").update(snapshotProjectBytes).digest("hex");
            const snapshotHash: string = crypto.createHash("sha256").update(`snap:${blobSha}`).digest("hex");

            ConfigBlobRecord.create(
                em,
                {
                    sha256: blobSha,
                    size: snapshotProjectBytes.length,
                    content: snapshotProjectBytes,
                },
            );
            em.persist(new ConfigSnapshotRecord({
                hash: snapshotHash,
                createdAt: new Date("2026-11-01T00:00:00.000Z"),
                entries: [
                    {
                        path: "config/projects/retired/retired.project.json",
                        sha256: blobSha,
                        size: snapshotProjectBytes.length,
                    },
                ],
            }));

            const deletedReleaseId: string = crypto.randomUUID();
            ReleaseRecord.create(
                em,
                {
                    id: deletedReleaseId,
                    projectId: DELETED_PROJECT_ID,
                    version: "2.4.0",
                    createdAt: new Date("2026-11-01T12:00:00.000Z"),
                    createdBy: "u-1",
                    createdByName: "Operator",
                    note: null,
                    configHash: snapshotHash,
                    packages: [],
                },
            );

            const deletedDeployment: DeploymentRecord = DeploymentRecord.create(
                em,
                {
                    id: crypto.randomUUID(),
                    releaseId: deletedReleaseId,
                    processRunId: "run-deleted-1",
                    projectId: DELETED_PROJECT_ID,
                    environmentId: DELETED_ENV_ID,
                    stage: "production",
                    source: "ui",
                    requestedBy: "u-1",
                    requestedByName: "Operator",
                    requestedAt: new Date("2026-11-01T12:05:00.000Z"),
                    configHash: snapshotHash,
                },
            );
            deletedDeployment.succeed(new Date("2026-11-01T12:05:15.000Z"));
        });
    }
    finally {
        await database.close();
    }

    return result;
}

// =====================================================================================================================
async function assertPagesRenderValidBrokenAndHistoricalNames(baseUrl: string): Promise<void> {
    const boardHtml: string = await fetchText(`${baseUrl}/board`);
    assert.match(boardHtml, /Fixture Project/);
    assert.match(boardHtml, /Yacht Charter Local/);
    assert.match(boardHtml, /config error/);
    assert.match(boardHtml, /is-disabled-config/);
    assert.match(boardHtml, /local-dev-env/);
    assert.match(boardHtml, /Retired Analytics/);
    assert.match(boardHtml, /retired-prod-env/);
    assert.doesNotMatch(boardHtml, new RegExp(BROKEN_PROJECT_ID));
    assert.doesNotMatch(boardHtml, new RegExp(BROKEN_ENV_ID));
    assert.doesNotMatch(boardHtml, new RegExp(DELETED_PROJECT_ID));
    assert.doesNotMatch(boardHtml, new RegExp(DELETED_ENV_ID));

    const projectsHtml: string = await fetchText(`${baseUrl}/projects`);
    assert.match(projectsHtml, /Fixture Project/);
    assert.match(projectsHtml, /Yacht Charter Local/);
    assert.match(projectsHtml, /row-broken/);

    const targetsHtml: string = await fetchText(`${baseUrl}/targets`);
    assert.match(targetsHtml, /web-1/);
    assert.match(targetsHtml, /local-development/);
    assert.match(targetsHtml, /row-broken/);

    const environmentsHtml: string = await fetchText(`${baseUrl}/environments`);
    assert.match(environmentsHtml, /Prod/);
    assert.match(environmentsHtml, /local-dev-env/);
    assert.match(environmentsHtml, /row-broken/);

    const packageReposHtml: string = await fetchText(`${baseUrl}/package-repositories`);
    assert.match(packageReposHtml, /legacy-mobula-repo/);
    assert.match(packageReposHtml, /row-broken/);

    const processesHtml: string = await fetchText(`${baseUrl}/processes`);
    assert.match(processesHtml, /Deploy Yacht Charter Local/);
    assert.match(processesHtml, /is-disabled-config/);

    const pipelinesHtml: string = await fetchText(`${baseUrl}/pipelines`);
    assert.match(pipelinesHtml, /standard/);
    assert.match(pipelinesHtml, /cyclic-pipeline/);
    assert.match(pipelinesHtml, /is-disabled-config/);

    const deploymentsHtml: string = await fetchText(`${baseUrl}/deployments`);
    assert.match(deploymentsHtml, /Yacht Charter Local/);
    assert.match(deploymentsHtml, /local-dev-env/);
    assert.match(deploymentsHtml, /Retired Analytics/);
    assert.match(deploymentsHtml, /retired-prod-env/);

    const releasesHtml: string = await fetchText(`${baseUrl}/releases`);
    assert.match(releasesHtml, /Yacht Charter Local/);
    assert.match(releasesHtml, /Retired Analytics/);

    const configHtml: string = await fetchText(`${baseUrl}/config`);
    assert.match(configHtml, /valid definitions are loaded, and broken ones are disabled/);
}

// =====================================================================================================================
async function fetchText(url: string): Promise<string> {
    const response: Response = await fetch(url);
    assert.equal(response.status, 200, `Expected 200 from ${url}, got ${response.status}`);
    const result: string = await response.text();

    return result;
}

// =====================================================================================================================
async function assertApiReportsBrokenProjectAndEnvironmentConfigErrors(
    baseUrl: string,
    brokenReleaseId: string,
): Promise<void> {
    // creating a release for a broken project by name returns 422 with its configuration error instead of 404
    const brokenByNameResponse: Response = await postJson(
        `${baseUrl}/api/releases`,
        {
            project: "Yacht Charter Local",
            packageVersions: { app: "0.1.0-151" },
        },
    );
    assert.equal(brokenByNameResponse.status, 422);
    const brokenByNameBody: JsonErrorBody = (await brokenByNameResponse.json()) as JsonErrorBody;
    assert.equal(brokenByNameBody.error, "refused");
    assert.match(
        brokenByNameBody.message,
        /No release of the project "Yacht Charter Local" can be made while its configuration has an error:/,
    );
    assert.match(brokenByNameBody.message, /legacy-mobula-repo/);

    // creating a release for a broken project by UUID also returns 422 with its configuration error
    const brokenByIdResponse: Response = await postJson(
        `${baseUrl}/api/releases`,
        {
            projectId: BROKEN_PROJECT_ID,
            packageVersions: { app: "0.1.0-151" },
        },
    );
    assert.equal(brokenByIdResponse.status, 422);
    const brokenByIdBody: JsonErrorBody = (await brokenByIdResponse.json()) as JsonErrorBody;
    assert.equal(brokenByIdBody.error, "refused");
    assert.match(brokenByIdBody.message, /Yacht Charter Local/);

    // a genuinely nonexistent project still returns 404
    const unknownProjectResponse: Response = await postJson(
        `${baseUrl}/api/releases`,
        {
            project: "Completely Nonexistent Project",
            packageVersions: { app: "1.0.0" },
        },
    );
    assert.equal(unknownProjectResponse.status, 404);
    const unknownProjectBody: JsonErrorBody = (await unknownProjectResponse.json()) as JsonErrorBody;
    assert.equal(unknownProjectBody.message, "There is no such project.");

    // deploying an existing release of a broken project explains the broken project configuration
    const deployBrokenProjectResponse: Response = await postJson(
        `${baseUrl}/api/deployments`,
        {
            releaseId: brokenReleaseId,
            environment: "Staging",
        },
    );
    assert.equal(deployBrokenProjectResponse.status, 422);
    const deployBrokenProjectBody: JsonErrorBody = (await deployBrokenProjectResponse.json()) as JsonErrorBody;
    assert.equal(deployBrokenProjectBody.error, "refused");
    assert.match(
        deployBrokenProjectBody.message,
        /The project "Yacht Charter Local" cannot be deployed while its configuration has an error:/,
    );

    // creating a release of the valid project succeeds, and deploying it to a broken environment reports 422
    const validReleaseResponse: Response = await postJson(
        `${baseUrl}/api/releases`,
        {
            project: "Fixture Project",
            version: "1.0.0-broken-env-check",
            packageVersions: { app: "1.0.0" },
        },
    );
    assert.equal(validReleaseResponse.status, 201);
    const createdValidRelease: CreatedReleaseBody = (await validReleaseResponse.json()) as CreatedReleaseBody;

    const deployBrokenEnvResponse: Response = await postJson(
        `${baseUrl}/api/deployments`,
        {
            releaseId: createdValidRelease.id,
            environment: "local-dev-env",
        },
    );
    assert.equal(deployBrokenEnvResponse.status, 422);
    const deployBrokenEnvBody: JsonErrorBody = (await deployBrokenEnvResponse.json()) as JsonErrorBody;
    assert.equal(deployBrokenEnvBody.error, "refused");
    assert.match(
        deployBrokenEnvBody.message,
        /The environment "local-dev-env" cannot be deployed to while its configuration has an error:/,
    );
}

// =====================================================================================================================
async function postJson(url: string, payload: ApiPostPayload): Promise<Response> {
    const result: Response = await fetch(
        url,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        },
    );

    return result;
}
