import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { Process } from "@quantgebra/workdog-config/automation/process.js";
import { Step } from "@quantgebra/workdog-config/automation/step.js";
import { Command } from "@quantgebra/workdog-config/execution/command.js";
import { ProcessRunRequest } from "@quantgebra/workdog-runtime/automation/process-run-request.js";
import type { ProcessRunResponse } from "@quantgebra/workdog-runtime/automation/process-run-response.js";
import type { ProcessRunner } from "@quantgebra/workdog-runtime/automation/process-runner.js";
import type { TargetRunOptions } from "@quantgebra/workdog-runtime/workers/target-executor.js";
import { ProcessRun } from "@quantgebra/workdog-runtime/records/process-run.js";
import * as path from "node:path";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import type { EntityManager } from "@mikro-orm/core";
import { ConfigRepositories } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/server/DeployServerConfig.ts";
import { DeployServer } from "@quantgebra/yarddog-server/server/DeployServer.ts";
import { HttpServerConfig } from "@quantgebra/yarddog-server/http/HttpServerConfig.ts";
import { HttpServer } from "@quantgebra/yarddog-server/http/HttpServer.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";
import * as crypto from "node:crypto";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import { PackageCatalog } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { PackageVersions } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import {
    RunnableTarget,
    RunnableTargetExecutor,
} from "@quantgebra/yarddog-runtime/tests/support/RunnableTarget.ts";


// =====================================================================================================================
// where the api says a configuration file is: the fixture configuration is one config repository named after its folder
function origin(file: string): ConfigSource {
    return {
        repositoryName: "config",
        file,
    };
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const deployServer: DeployServer = await DeployServer.create(
        new DeployServerConfig(
            pathsModule.PLUGINS_DIRECTORY,
            ConfigRepositories.fromDirectory(pathsModule.CONFIG_FIXTURES_DIRECTORY),
            ":memory:",
        ),
    );

    try {
        await healthCheckAnswersWithJson(deployServer);
        await otherPathsAnswerWithJson404(deployServer);
        await stoppedServerNoLongerAnswers(deployServer);
        await portInUseFailsTheStartClearly(deployServer);
        await targetsAreListedWithoutHowToReachThem(deployServer);
        await projectsAreListedWithTheirPipeline(deployServer);
        await oneProjectIsShownAndAnUnknownOneIsNotFound(deployServer);
        await environmentsAreListedByNameWithoutTheirVariables(deployServer);
        await oneEnvironmentIsShownAndAnUnknownOneIsNotFound(deployServer);
        await pipelinesAreListedByNameWithTheirStages(deployServer);
        await onePipelineIsShownAndAnUnknownOneIsNotFound(deployServer);
        await processesAreListedWithTheirTargetsStepsAndProjects(deployServer);
        await oneProcessIsShownAndAnUnknownOneIsNotFound(deployServer);
        await configRepositoriesAreListedWithoutWhereTheyAre(deployServer);

        const seededRuns: SeededRuns = await seedARunAndTwoDeployments(deployServer);

        await deploymentsAreListedAndFiltered(deployServer, seededRuns);
        await oneDeploymentIsShownWithItsReleaseAndNamesNowKnown(deployServer, seededRuns);
        await processRunsAreListedAndShownWithTheirSteps(deployServer, seededRuns);
        await stepOutputIsShownAsPlainText(deployServer, seededRuns);
        await userInterfaceIsServedBesideTheApiWhenThereIsAFolderForIt(deployServer);
        await deploymentPagesShowWhatHappenedAndEscapeWhatTheyShow(deployServer, seededRuns);
        await otherPagesShowTheConfigurationAndTheRuns(deployServer, seededRuns);
        await packageRepositoriesAreListedWithTheirPackagesAndVersionsInTheApi(deployServer);
        await packageRepositoryPagesShowPackagesAndTheirVersions(deployServer);
        await packageCatalogGivesUpOnARepositoryThatDoesNotAnswer(deployServer);
        await boardAndTargetDetailPagesShowInventoryAndHistory(deployServer, seededRuns);
        await historyPagesArePaginatedAndSearched(deployServer);
    }
    finally {
        await deployServer.close();
    }

    console.log("All http server scenarios passed.");
}

// =====================================================================================================================
// an http server on a port the system chooses, so that scenarios never fight over a port
async function startedOnAFreePort(
    deployServer: DeployServer,
): Promise<HttpServer> {
    const result: HttpServer = new HttpServer(
        deployServer,
        new HttpServerConfig("127.0.0.1", 0),
    );

    await result.start();

    return result;
}

// =====================================================================================================================
async function healthCheckAnswersWithJson(deployServer: DeployServer): Promise<void> {
    console.log("1. the health check answers 200 with json, and does not say which framework answers");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/health`);

        assert.equal(response.status, 200);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.equal(response.headers.get("x-powered-by"), null);
        assert.deepEqual(await response.json(), {
            status: "ok",
            version: "0.2.0-dev",
            commit: null,
            builtAt: null,
        });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function otherPathsAnswerWithJson404(deployServer: DeployServer): Promise<void> {
    console.log("2. a path that does not exist answers 404 with json, not an html page");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/nothing-here`);

        assert.equal(response.status, 404);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.deepEqual(await response.json(), { error: "not_found" });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function stoppedServerNoLongerAnswers(deployServer: DeployServer): Promise<void> {
    console.log("3. a stopped http server frees its port, and starting one twice or reading its port early is refused");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);
    const port: number = httpServer.listeningPort();

    await assert.rejects(httpServer.start(), /already started/);

    // a connection that is kept alive must not hold the stop up
    await fetch(`http://127.0.0.1:${port}/api/health`);
    await httpServer.stop();
    await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`));
    assert.throws(() => httpServer.listeningPort(), /not listening/);
    await httpServer.stop();
    console.log("PASS\n");
}

// =====================================================================================================================
async function portInUseFailsTheStartClearly(deployServer: DeployServer): Promise<void> {
    console.log("4. starting on a port that is in use fails with a message that names the port");

    const firstHttpServer: HttpServer = await startedOnAFreePort(deployServer);
    const port: number = firstHttpServer.listeningPort();
    const secondHttpServer: HttpServer = new HttpServer(
        deployServer,
        new HttpServerConfig("127.0.0.1", port),
    );

    try {
        await assert.rejects(secondHttpServer.start(), /Port \d+ on 127\.0\.0\.1 is already in use\./);
        assert.throws(() => secondHttpServer.listeningPort(), /not listening/);
    }
    finally {
        await firstHttpServer.stop();
    }

    // after the failed start cleaned up its listeners, the server instance can bind once the port is free
    await secondHttpServer.start();

    try {
        const response: Response = await fetch(`http://127.0.0.1:${secondHttpServer.listeningPort()}/api/health`);
        assert.equal(response.status, 200);
    }
    finally {
        await secondHttpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function targetsAreListedWithoutHowToReachThem(deployServer: DeployServer): Promise<void> {
    console.log("5. GET /api/targets lists every target by name, with only the fields the api shows");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/targets`);
        const text: string = await response.text();

        assert.equal(response.status, 200);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.deepEqual(JSON.parse(text), {
            targets: [
                {
                    id: fixtureIdsModule.DB_TARGET_ID,
                    name: "db-1",
                    origin: origin("targets/db/db-1.target.json"),
                    readme: null,
                    type: "ssh",
                    workDirectory: "yarddog-work/db-1",
                    tags: ["db", "unix"],
                },
                {
                    id: fixtureIdsModule.WEB_TARGET_ID,
                    name: "web-1",
                    origin: origin("targets/web-1.target.json"),
                    readme: null,
                    type: "ssh",
                    workDirectory: "yarddog-work/web-1",
                    tags: ["unix", "web"],
                },
                {
                    id: fixtureIdsModule.WINDOWS_TARGET_ID,
                    name: "win-1",
                    origin: origin("targets/win-1.target.json"),
                    readme: null,
                    type: "ssh",
                    workDirectory: "yarddog-work/win-1",
                    tags: ["windows"],
                },
            ],
        });

        // how to reach a machine, such as the host and user of an ssh target, is not part of the response
        assert.doesNotMatch(text, /db-1\.example|web-1\.example|win-1\.example|deploy@/);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function projectsAreListedWithTheirPipeline(deployServer: DeployServer): Promise<void> {
    console.log("6. GET /api/projects lists the projects with their processes and pipeline");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/projects`);
        const text: string = await response.text();

        assert.equal(response.status, 200);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.deepEqual(JSON.parse(text), {
            projects: [
                {
                    id: fixtureIdsModule.FIXTURE_PROJECT_ID,
                    name: "Fixture Project",
                    origin: origin("projects/fixture-project/fixture-project.project.json"),
                    readme: null,
                    packages: [
                        {
                            alias: "app",
                            name: "fixture-package",
                            packageRepository: {
                                id: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
                                name: "artifacts",
                            },
                        },
                    ],
                    processes: [
                        {
                            role: "deploy",
                            id: fixtureIdsModule.FIXTURE_PROJECT_DEPLOY_PROCESS_ID,
                            name: "Fixture process",
                        },
                    ],
                    pipeline: {
                        id: fixtureIdsModule.STANDARD_PIPELINE_ID,
                        name: "standard",
                        stages: [
                            {
                                name: "dev",
                                after: [],
                                environment: {
                                    id: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                                    name: "Dev",
                                },
                            },
                            {
                                name: "prod",
                                after: ["dev"],
                                environment: {
                                    id: fixtureIdsModule.PROD_ENVIRONMENT_ID,
                                    name: "Prod",
                                },
                            },
                        ],
                    },
                },
            ],
        });

        // where the package repository is, and which variables hold its credentials, are not part of the response
        assert.doesNotMatch(text, /packrat\.invalid|FIXTURE_REPO/);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function oneProjectIsShownAndAnUnknownOneIsNotFound(deployServer: DeployServer): Promise<void> {
    console.log("7. GET /api/projects/{id} shows one project, and an id that no project has is a json 404");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const base: string = `http://127.0.0.1:${httpServer.listeningPort()}/api/projects`;
        const foundResponse: Response = await fetch(`${base}/${fixtureIdsModule.FIXTURE_PROJECT_ID}`);
        const missingResponse: Response = await fetch(`${base}/${fixtureIdsModule.UNKNOWN_PROJECT_ID}`);

        assert.equal(foundResponse.status, 200);
        assert.equal(((await foundResponse.json()) as { name: string }).name, "Fixture Project");
        assert.equal(missingResponse.status, 404);
        assert.deepEqual(await missingResponse.json(), { error: "not_found" });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function environmentsAreListedByNameWithoutTheirVariables(deployServer: DeployServer): Promise<void> {
    console.log("8. GET /api/environments lists the environments by name, with their targets");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/environments`);
        const text: string = await response.text();

        assert.equal(response.status, 200);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.deepEqual(JSON.parse(text), {
            environments: [
                {
                    id: fixtureIdsModule.CANARY_ENVIRONMENT_ID,
                    name: "Canary",
                    origin: origin("environments/canary.environment.json"),
                    readme: null,
                    targets: [],
                },
                {
                    id: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                    name: "Dev",
                    origin: origin("environments/dev.environment.json"),
                    readme: null,
                    targets: [
                        {
                            id: fixtureIdsModule.WEB_TARGET_ID,
                            name: "web-1",
                        },
                        {
                            id: fixtureIdsModule.WINDOWS_TARGET_ID,
                            name: "win-1",
                        },
                    ],
                },
                {
                    id: fixtureIdsModule.PROD_ENVIRONMENT_ID,
                    name: "Prod",
                    origin: origin("environments/prod.environment.json"),
                    readme: null,
                    targets: [
                        {
                            id: fixtureIdsModule.WEB_TARGET_ID,
                            name: "web-1",
                        },
                        {
                            id: fixtureIdsModule.DB_TARGET_ID,
                            name: "db-1",
                        },
                    ],
                },
            ],
        });

        // the variables of an environment, and the names of the process variables that they refer to, are not shown
        assert.doesNotMatch(text, /LEVEL|warn|FIXTURE_TOKEN/);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function oneEnvironmentIsShownAndAnUnknownOneIsNotFound(deployServer: DeployServer): Promise<void> {
    console.log("9. GET /api/environments/{id} shows one environment, and an id that none has is a json 404");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const base: string = `http://127.0.0.1:${httpServer.listeningPort()}/api/environments`;
        const foundResponse: Response = await fetch(`${base}/${fixtureIdsModule.PROD_ENVIRONMENT_ID}`);
        const missingResponse: Response = await fetch(`${base}/${fixtureIdsModule.UNKNOWN_ENVIRONMENT_ID}`);

        assert.equal(foundResponse.status, 200);
        assert.equal(((await foundResponse.json()) as { name: string }).name, "Prod");
        assert.equal(missingResponse.status, 404);
        assert.deepEqual(await missingResponse.json(), { error: "not_found" });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function pipelinesAreListedByNameWithTheirStages(deployServer: DeployServer): Promise<void> {
    console.log("10. GET /api/pipelines lists the pipelines by name, with their stages and no environments");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/pipelines`);

        assert.equal(response.status, 200);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.deepEqual(await response.json(), {
            pipelines: [
                {
                    id: fixtureIdsModule.STANDARD_PIPELINE_ID,
                    name: "standard",
                    origin: origin("pipelines/standard.pipeline.json"),
                    readme: null,
                    stages: [
                        {
                            name: "dev",
                            after: [],
                        },
                        {
                            name: "prod",
                            after: ["dev"],
                        },
                    ],
                },
                {
                    id: fixtureIdsModule.WITH_CANARY_PIPELINE_ID,
                    name: "with canary",
                    origin: origin("pipelines/with-canary.pipeline.json"),
                    readme: null,
                    stages: [
                        {
                            name: "dev",
                            after: [],
                        },
                        {
                            name: "canary",
                            after: ["dev"],
                        },
                        {
                            name: "prod",
                            after: ["canary"],
                        },
                    ],
                },
            ],
        });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function onePipelineIsShownAndAnUnknownOneIsNotFound(deployServer: DeployServer): Promise<void> {
    console.log("11. GET /api/pipelines/{id} shows one pipeline, and an id that none has is a json 404");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const base: string = `http://127.0.0.1:${httpServer.listeningPort()}/api/pipelines`;
        const foundResponse: Response = await fetch(`${base}/${fixtureIdsModule.WITH_CANARY_PIPELINE_ID}`);
        const missingResponse: Response = await fetch(`${base}/f0000000-0000-4000-8000-0000000000ff`);

        assert.equal(foundResponse.status, 200);
        assert.equal(((await foundResponse.json()) as { name: string }).name, "with canary");
        assert.equal(missingResponse.status, 404);
        assert.deepEqual(await missingResponse.json(), { error: "not_found" });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function processesAreListedWithTheirTargetsStepsAndProjects(deployServer: DeployServer): Promise<void> {
    console.log("12. GET /api/processes lists the processes by name, with their steps and the projects that use them");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}/api/processes`);
        const text: string = await response.text();

        assert.equal(response.status, 200);
        assert.match(String(response.headers.get("content-type")), /application\/json/);
        assert.deepEqual(JSON.parse(text), {
            processes: [
                {
                    id: fixtureIdsModule.FIXTURE_PROJECT_DEPLOY_PROCESS_ID,
                    name: "Fixture process",
                    origin: origin("projects/fixture-project/processes/deploy.process.json"),
                    readme: null,
                    steps: [
                        {
                            name: "Say hello",
                            targets: {
                                allOf: [],
                                anyOf: ["unix"],
                                noneOf: ["windows"],
                            },
                        },
                    ],
                    projects: [
                        {
                            id: fixtureIdsModule.FIXTURE_PROJECT_ID,
                            name: "Fixture Project",
                            role: "deploy",
                        },
                    ],
                },
                {
                    id: fixtureIdsModule.FIXTURE_PROCESS_ID,
                    name: "Say hello",
                    origin: origin("processes/hello.process.json"),
                    readme: null,
                    steps: [
                        {
                            name: "Say hello",
                            targets: {
                                allOf: [],
                                anyOf: [],
                                noneOf: [],
                            },
                        },
                    ],
                    projects: [],
                },
            ],
        });

        // the scripts that the steps run are not part of the response
        assert.doesNotMatch(text, /step\.sh|scriptPath/);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function oneProcessIsShownAndAnUnknownOneIsNotFound(deployServer: DeployServer): Promise<void> {
    console.log("13. GET /api/processes/{id} shows one process, and an id that none has is a json 404");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const base: string = `http://127.0.0.1:${httpServer.listeningPort()}/api/processes`;
        const foundResponse: Response = await fetch(`${base}/${fixtureIdsModule.FIXTURE_PROCESS_ID}`);
        const missingResponse: Response = await fetch(`${base}/${fixtureIdsModule.UNKNOWN_PROCESS_ID}`);

        assert.equal(foundResponse.status, 200);
        assert.equal(((await foundResponse.json()) as { name: string }).name, "Say hello");
        assert.equal(missingResponse.status, 404);
        assert.deepEqual(await missingResponse.json(), { error: "not_found" });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
// what the scenarios about runs and deployments need to know about the records that were made for them
type SeededRuns = {
    runId: string;
    succeededDeploymentId: string;
    failedDeploymentId: string;
};

// =====================================================================================================================
// a target that prints something to each of its outputs instead of running a command
class PrintingTarget extends RunnableTarget {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    constructor() {
        super({
            id: crypto.randomUUID(),
            name: "printer",
            workDirectory: "unused",
            tags: [],
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return "printer";
    }

    // -----------------------------------------------------------------------------------------------------------------
    public async run(_command: Command, options: TargetRunOptions): Promise<void> {
        options.output?.writeStdout("hello from the target\n");
        options.output?.writeStderr("a warning\n");
        await options.output?.waitForWrites();
    }
}

// =====================================================================================================================
// a step that needs nothing from its subject
class PrintingStep extends Step<string> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public command(_subject: string): Command {
        return new Command("print", [], {});
    }
}

// =====================================================================================================================
// runs a process for real, so that the records of a run and its step exist with their output files, and records a
// successful deployment of the fixture project to Dev, which carried out that run, and a failed one to an environment
// that the configuration does not have (any more)
async function seedARunAndTwoDeployments(deployServer: DeployServer): Promise<SeededRuns> {
    const process: Process<string> = new Process<string>(crypto.randomUUID(), "Seeded process", "seeded/process.json");

    process.addStep(new PrintingStep("Seed step", process));

    deployServer.automationServer.processRunner.executors.register(RunnableTarget.TYPE, new RunnableTargetExecutor());

    const processRunner: ProcessRunner = deployServer.automationServer.processRunner;
    const response: ProcessRunResponse = processRunner.start(new ProcessRunRequest<string>({
        process,
        subject: "seed",
        targets: [new PrintingTarget()],
        resolveVariables: () => ({ values: {}, secrets: [] }),
        lockScope: "seeded",
        source: "seed",
        requestedBy: "seed-user",
        requestedByName: "Seed User",
        requestedAt: new Date().toISOString(),
        labels: { purpose: "http test" },
    }));

    await response.waitForCompletion();

    const releaseId: string = crypto.randomUUID();
    const releaseRecord: ReleaseRecord = await deployServer.entityManager.transactional(
        (entityManager: EntityManager) => ReleaseRecord.create(
            entityManager,
            {
                id: releaseId,
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                version: "9.9.9",
                createdAt: new Date("2026-02-01T00:00:00.000Z"),
                createdBy: "seed-user",
                createdByName: "Seed User",
                note: null,
                configHash: "",
                packages: [
                    {
                        alias: "app",
                        packageName: "fixture-package",
                        packageRepositoryId: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
                        packageVersion: "9.9.9",
                    },
                ],
            },
        ),
    );
    const succeededId: string = crypto.randomUUID();
    const failedId: string = crypto.randomUUID();

    await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
        const succeededDeployment: DeploymentRecord = DeploymentRecord.create(
            entityManager,
            {
                id: succeededId,
                releaseId: releaseRecord.id,
                processRunId: response.processRun.runId,
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                stage: "dev",
                source: "test",
                requestedBy: "seed-user",
                requestedByName: "Seed User",
                requestedAt: new Date("2026-02-01T00:00:01.000Z"),
            },
        );
        const failedDeployment: DeploymentRecord = DeploymentRecord.create(
            entityManager,
            {
                id: failedId,
                releaseId: releaseRecord.id,
                processRunId: "run-that-is-gone",
                projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                environmentId: fixtureIdsModule.UNKNOWN_ENVIRONMENT_ID,
                stage: "old",
                source: "cron",
                requestedBy: "cron-user",
                requestedByName: "Cron",
                requestedAt: new Date("2026-02-02T00:00:01.000Z"),
            },
        );

        succeededDeployment.succeed(new Date("2026-02-01T00:00:02.000Z"));
        failedDeployment.fail(new Error("it failed <script>alert(1)</script>"), new Date("2026-02-02T00:00:02.000Z"));
    });

    return {
        runId: response.processRun.runId,
        succeededDeploymentId: succeededId,
        failedDeploymentId: failedId,
    };
}

// =====================================================================================================================
// what a path of the api answers with, and the json it answered
type ApiAnswer = {
    status: number;
    body: unknown;
    text: string;
};

// =====================================================================================================================
async function get(httpServer: HttpServer, apiPath: string): Promise<ApiAnswer> {
    const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}${apiPath}`);
    const text: string = await response.text();
    let body: unknown = null;

    if (String(response.headers.get("content-type")).includes("json")) {
        body = JSON.parse(text);
    }

    return {
        status: response.status,
        body,
        text,
    };
}

// =====================================================================================================================
async function configRepositoriesAreListedWithoutWhereTheyAre(deployServer: DeployServer): Promise<void> {
    console.log("14. GET /api/config-repositories lists the config repositories, and not where they are");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const answer: ApiAnswer = await get(httpServer, "/api/config-repositories");

        assert.equal(answer.status, 200);
        assert.deepEqual(answer.body, {
            repositories: [
                {
                    name: "config",
                    type: "directory",
                },
            ],
        });
        assert.doesNotMatch(answer.text, /fixtures/);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function deploymentsAreListedAndFiltered(deployServer: DeployServer, seededRuns: SeededRuns): Promise<void> {
    console.log("15. GET /api/deployments lists the latest first, can be filtered and limited, and refuses bad ones");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);
    const idsOf: (answer: ApiAnswer) => string[] = (answer: ApiAnswer) =>
        (answer.body as { deployments: { id: string }[] }).deployments.map((deployment) => deployment.id);

    try {
        assert.deepEqual(
            idsOf(await get(httpServer, "/api/deployments")),
            [seededRuns.failedDeploymentId, seededRuns.succeededDeploymentId],
        );
        assert.deepEqual(
            idsOf(await get(httpServer, "/api/deployments?status=success")),
            [seededRuns.succeededDeploymentId],
        );
        assert.deepEqual(
            idsOf(await get(httpServer, `/api/deployments?environmentId=${fixtureIdsModule.UNKNOWN_ENVIRONMENT_ID}`)),
            [seededRuns.failedDeploymentId],
        );
        assert.deepEqual(
            idsOf(await get(httpServer, `/api/deployments?projectId=${fixtureIdsModule.UNKNOWN_PROJECT_ID}`)),
            [],
        );
        assert.deepEqual(idsOf(await get(httpServer, "/api/deployments?limit=1")), [seededRuns.failedDeploymentId]);

        for (const bad of ["limit=0", "limit=201", "limit=abc", "status=bogus"]) {
            const answer: ApiAnswer = await get(httpServer, `/api/deployments?${bad}`);

            assert.equal(answer.status, 400, bad);
            assert.equal((answer.body as { error: string }).error, "bad_request");
        }
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function oneDeploymentIsShownWithItsReleaseAndNamesNowKnown(
    deployServer: DeployServer,
    seededRuns: SeededRuns,
): Promise<void> {
    console.log("16. GET /api/deployments/{id} shows what was deployed where, with names only when they still exist");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const succeededAnswer: ApiAnswer = await get(
            httpServer,
            `/api/deployments/${seededRuns.succeededDeploymentId}`,
        );
        const failedAnswer: ApiAnswer = await get(httpServer, `/api/deployments/${seededRuns.failedDeploymentId}`);
        const missingAnswer: ApiAnswer = await get(httpServer, "/api/deployments/no-such-deployment");

        assert.equal(succeededAnswer.status, 200);
        assert.deepEqual(succeededAnswer.body, {
            id: seededRuns.succeededDeploymentId,
            status: "success",
            project: {
                id: fixtureIdsModule.FIXTURE_PROJECT_ID,
                name: "Fixture Project",
            },
            environment: {
                id: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                name: "Dev",
            },
            stage: "dev",
            release: {
                id: (succeededAnswer.body as { release: { id: string } }).release.id,
                version: "9.9.9",
                packages: [
                    {
                        alias: "app",
                        name: "fixture-package",
                        version: "9.9.9",
                    },
                ],
            },
            source: "test",
            requestedBy: {
                id: "seed-user",
                name: "Seed User",
            },
            note: null,
            isOutOfOrder: false,
            config: {
                hash: null,
                areCurrentFiles: false,
                origins: null,
            },
            environmentHash: null,
            requestedAt: "2026-02-01T00:00:01.000Z",
            startedAt: "2026-02-01T00:00:01.000Z",
            endedAt: (succeededAnswer.body as { endedAt: string }).endedAt,
            errorMessage: null,
            processRunId: seededRuns.runId,
        });
        assert.deepEqual((failedAnswer.body as { environment: unknown }).environment, {
            id: fixtureIdsModule.UNKNOWN_ENVIRONMENT_ID,
            name: null,
        });
        assert.equal(
            (failedAnswer.body as { errorMessage: string }).errorMessage,
            "it failed <script>alert(1)</script>",
        );
        assert.equal(missingAnswer.status, 404);
        assert.deepEqual(missingAnswer.body, { error: "not_found" });
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function processRunsAreListedAndShownWithTheirSteps(
    deployServer: DeployServer,
    seededRuns: SeededRuns,
): Promise<void> {
    console.log("17. GET /api/process-runs lists runs, and GET /api/process-runs/{id} shows one with its steps");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const list: ApiAnswer = await get(httpServer, "/api/process-runs");
        const none: ApiAnswer = await get(httpServer, "/api/process-runs?status=running");
        const one: ApiAnswer = await get(httpServer, `/api/process-runs/${seededRuns.runId}`);
        const missingAnswer: ApiAnswer = await get(httpServer, "/api/process-runs/no-such-run");
        const run = one.body as { runId: string; steps: { stepId: string; target: { name: string } }[] };

        const listedRuns: { runId: string }[] = (list.body as { processRuns: { runId: string }[] }).processRuns;

        assert.deepEqual(listedRuns.map((item) => item.runId), [seededRuns.runId]);
        assert.deepEqual(none.body, { processRuns: [] });
        assert.equal(one.status, 200);
        assert.equal(run.runId, seededRuns.runId);
        assert.deepEqual(one.body, {
            runId: seededRuns.runId,
            processId: (one.body as { processId: string }).processId,
            processName: "Seeded process",
            status: "success",
            source: "seed",
            requestedAt: (one.body as { requestedAt: string }).requestedAt,
            startedAt: (one.body as { startedAt: string }).startedAt,
            endedAt: (one.body as { endedAt: string }).endedAt,
            errorMessage: null,
            labels: { purpose: "http test" },
            steps: [
                {
                    stepId: run.steps[0]?.stepId,
                    stepIndex: 0,
                    stepName: "Seed step",
                    target: {
                        id: (one.body as { steps: { target: { id: string } }[] }).steps[0]?.target.id,
                        name: "printer",
                    },
                    status: "success",
                    startedAt: (one.body as { steps: { startedAt: string }[] }).steps[0]?.startedAt,
                    endedAt: (one.body as { steps: { endedAt: string }[] }).steps[0]?.endedAt,
                    errorMessage: null,
                },
            ],
        });
        // where the logs are on the machine is not part of the response
        assert.doesNotMatch(one.text, /yarddog-logs|stdout\.log/);
        assert.equal(missingAnswer.status, 404);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function stepOutputIsShownAsPlainText(deployServer: DeployServer, seededRuns: SeededRuns): Promise<void> {
    console.log("18. GET /api/process-runs/{id}/steps/{stepId}/stdout and stderr show what the step printed");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const shownAnswer: ApiAnswer = await get(httpServer, `/api/process-runs/${seededRuns.runId}`);
        const run = shownAnswer.body as { steps: { stepId: string }[] };
        const stepId: string = run.steps[0]?.stepId ?? "";
        const base: string = `/api/process-runs/${seededRuns.runId}/steps/${stepId}`;
        const stdout: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}${base}/stdout`);
        const stderr: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}${base}/stderr`);

        assert.equal(stdout.status, 200);
        assert.match(String(stdout.headers.get("content-type")), /text\/plain/);
        assert.equal(await stdout.text(), "hello from the target\n");
        assert.equal(await stderr.text(), "a warning\n");

        const executionAnswer: ApiAnswer = await get(httpServer, `${base}/execution`);
        assert.equal(executionAnswer.status, 200);
        const executionBody: {
            commandLine: string;
            shellPreview: string;
            variables: { name: string; value: string }[];
        } = executionAnswer.body as {
            commandLine: string;
            shellPreview: string;
            variables: { name: string; value: string }[];
        };
        assert.equal(typeof executionBody.commandLine, "string");
        assert.equal(Array.isArray(executionBody.variables), true);

        assert.equal((await get(httpServer, `${base}/nothing`)).status, 404);
        const noStep: ApiAnswer = await get(
            httpServer,
            `/api/process-runs/${seededRuns.runId}/steps/no-such-step/stdout`,
        );

        assert.equal(noStep.status, 404);
        assert.equal((await get(httpServer, `/api/process-runs/no-such-run/steps/${stepId}/stdout`)).status, 404);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
// an http server that serves the user interface too
async function startedWithTheUserInterface(deployServer: DeployServer): Promise<HttpServer> {
    const uiDirectory: string = path.join(pathsModule.REPOSITORY_ROOT, "yarddog-server", "ui");
    const result: HttpServer = new HttpServer(deployServer, new HttpServerConfig("127.0.0.1", 0, uiDirectory));

    await result.start();

    return result;
}

// =====================================================================================================================
// the text and status that a path of the user interface answers with
async function getPage(httpServer: HttpServer, pagePath: string): Promise<ApiAnswer> {
    const response: Response = await fetch(`http://127.0.0.1:${httpServer.listeningPort()}${pagePath}`);

    return {
        status: response.status,
        body: response.headers.get("content-type"),
        text: await response.text(),
    };
}

// =====================================================================================================================
async function userInterfaceIsServedBesideTheApiWhenThereIsAFolderForIt(deployServer: DeployServer): Promise<void> {
    console.log("19. the user interface is served beside the api, only when there is a folder, and 404s are pages");

    const withUi: HttpServer = await startedWithTheUserInterface(deployServer);
    const withoutUi: HttpServer = await startedOnAFreePort(deployServer);

    try {
        const home: ApiAnswer = await getPage(withUi, "/");
        const script: ApiAnswer = await getPage(withUi, "/live.js");
        const style: ApiAnswer = await getPage(withUi, "/style.css");
        const unknownAnswer: ApiAnswer = await getPage(withUi, "/no-such-page");
        const unknownApi: ApiAnswer = await getPage(withUi, "/api/no-such-thing");
        const api: ApiAnswer = await getPage(withUi, "/api/health");
        const noUi: ApiAnswer = await get(withoutUi, "/deployments");

        // the home page is the release board
        assert.equal(home.status, 200);
        assert.match(String(home.body), /text\/html/);
        assert.match(home.text, /<h1>Release board<\/h1>/);
        assert.match(home.text, /<a class="brand" href="\/board">/);
        assert.match(home.text, /<a href="\/projects">Projects<\/a>/);
        assert.equal(script.status, 200);
        assert.match(String(script.body), /javascript/);
        assert.equal(style.status, 200);
        assert.equal(unknownAnswer.status, 404);
        assert.match(String(unknownAnswer.body), /text\/html/);
        assert.match(unknownAnswer.text, /There is no page here\./);
        assert.equal(unknownApi.status, 404);
        assert.match(String(unknownApi.body), /json/);
        assert.deepEqual(JSON.parse(api.text), {
            status: "ok",
            version: "0.2.0-dev",
            commit: null,
            builtAt: null,
        });
        assert.equal(noUi.status, 404);
        assert.deepEqual(noUi.body, { error: "not_found" });
    }
    finally {
        await withUi.stop();
        await withoutUi.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function deploymentPagesShowWhatHappenedAndEscapeWhatTheyShow(
    deployServer: DeployServer,
    seededRuns: SeededRuns,
): Promise<void> {
    console.log("20. the deployment pages list and filter deployments, and show one with what its steps printed");

    const httpServer: HttpServer = await startedWithTheUserInterface(deployServer);

    try {
        const list: ApiAnswer = await getPage(httpServer, "/deployments");
        const failures: ApiAnswer = await getPage(httpServer, "/deployments?status=failure");
        const detail: ApiAnswer = await getPage(httpServer, `/deployments/${seededRuns.succeededDeploymentId}`);
        const failedAnswer: ApiAnswer = await getPage(httpServer, `/deployments/${seededRuns.failedDeploymentId}`);
        const missingAnswer: ApiAnswer = await getPage(httpServer, "/deployments/no-such-deployment");

        assert.equal(list.status, 200);
        assert.match(list.text, new RegExp(`href="/deployments/${seededRuns.succeededDeploymentId}"`));
        assert.match(list.text, new RegExp(`href="/deployments/${seededRuns.failedDeploymentId}"`));
        assert.match(list.text, /9\.9\.9|fixture-package 9\.9\.9/);
        assert.match(failures.text, new RegExp(`href="/deployments/${seededRuns.failedDeploymentId}"`));
        assert.doesNotMatch(failures.text, new RegExp(`href="/deployments/${seededRuns.succeededDeploymentId}"`));
        assert.match(failures.text, /<option value="failure" selected>/);

        // a deployment shows its project and environment by name, the release, and what its step printed, which is
        // text that is escaped like any other
        assert.equal(detail.status, 200);
        assert.match(detail.text, /<h1>\s*Fixture Project\s*<span class="deployment-heading-arrow" aria-hidden="true">&rarr;<\/span>\s*Dev\s*<\/h1>/);
        assert.match(detail.text, /app: fixture-package 9\.9\.9/);
        assert.match(detail.text, /Seed step/);
        assert.match(detail.text, /Command &amp; environment/);
        assert.match(detail.text, /Shell invocation/);
        assert.match(detail.text, /Environment variables/);
        assert.match(detail.text, /WORKDOG_WORK_DIR/);
        assert.match(detail.text, /hello from the target/);
        assert.match(detail.text, /a warning/);
        assert.doesNotMatch(detail.text, /yarddog-logs/);

        // an environment that the configuration does not have is shown by its id, and a message is not taken for markup
        assert.match(failedAnswer.text, /no longer configured/);
        assert.match(failedAnswer.text, /it failed &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
        assert.doesNotMatch(failedAnswer.text, /<script>alert/);
        assert.equal(missingAnswer.status, 404);
        assert.match(missingAnswer.text, /There is no deployment here\./);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function otherPagesShowTheConfigurationAndTheRuns(
    deployServer: DeployServer,
    seededRuns: SeededRuns,
): Promise<void> {
    console.log("21. the pages of runs, projects, pipelines, environments, targets, processes and config repositories");

    const httpServer: HttpServer = await startedWithTheUserInterface(deployServer);

    try {
        const runs: ApiAnswer = await getPage(httpServer, "/process-runs");
        const run: ApiAnswer = await getPage(httpServer, `/process-runs/${seededRuns.runId}`);
        const projects: ApiAnswer = await getPage(httpServer, "/projects");
        const project: ApiAnswer = await getPage(httpServer, `/projects/${fixtureIdsModule.FIXTURE_PROJECT_ID}`);
        const releases: ApiAnswer = await getPage(httpServer, "/releases");
        const pipelines: ApiAnswer = await getPage(httpServer, "/pipelines");
        const environments: ApiAnswer = await getPage(httpServer, "/environments");
        const targets: ApiAnswer = await getPage(httpServer, "/targets");
        const processes: ApiAnswer = await getPage(httpServer, "/processes");
        const config: ApiAnswer = await getPage(httpServer, "/config");
        const missingRun: ApiAnswer = await getPage(httpServer, "/process-runs/no-such-run");
        const missingProject: ApiAnswer = await getPage(httpServer, "/projects/no-such-project");

        assert.match(runs.text, new RegExp(`href="/process-runs/${seededRuns.runId}"`));
        assert.match(run.text, /<h1>Seeded process<\/h1>/);
        assert.match(run.text, /hello from the target/);
        assert.match(run.text, /http test/);
        assert.match(projects.text, /Fixture Project/);
        assert.match(project.text, /<h1>Fixture Project<\/h1>/);
        assert.match(project.text, /<a href="\/board" class="current">Release board<\/a>/);
        assert.match(project.text, /<a href="\/board">Release board<\/a> &rsaquo; <span>Fixture Project<\/span>/);
        assert.match(project.text, /<h2>Deployment state<\/h2>/);
        assert.match(project.text, /Last successful/);
        assert.match(project.text, /Latest activity/);
        assert.match(project.text, /Latest release <a href="\/releases\/[0-9a-f-]{36}">9\.9\.9<\/a>/);
        assert.match(project.text, /<h2>Packages<\/h2>/);
        assert.match(project.text, /<h2>Processes<\/h2>/);
        assert.doesNotMatch(project.text, /Packages &amp; processes/);
        assert.match(project.text, /first stage/);
        assert.match(project.text, /after dev/);
        assert.match(project.text, /Reached dev \(1\/2 stages\)/);
        assert.match(project.text, /class="release-stage-chip state-success"/);
        assert.match(project.text, /class="release-stage-chip state-next"/);
        assert.match(project.text, new RegExp(`href="/deployments/${seededRuns.succeededDeploymentId}"`));
        assert.match(project.text, /projects\/fixture-project\/fixture-project\.project\.json/);
        assert.match(releases.text, /Reached dev \(1\/2 stages\)/);
        assert.match(pipelines.text, /with canary/);
        assert.match(pipelines.text, /after canary/);
        assert.match(environments.text, /Canary/);
        assert.match(environments.text, /web-1/);
        assert.match(targets.text, /db-1/);
        assert.match(targets.text, /yarddog-work\/db-1/);
        assert.doesNotMatch(targets.text, /web-1\.example|deploy@/);
        assert.match(processes.text, /have any of unix; have none of windows/);
        assert.match(processes.text, /any \(every target of the environment\)/);
        assert.match(config.text, /<a class="row-title" href="\/config\/[0-9a-f-]{36}">config<\/a>/);
        assert.match(config.text, /<span class="badge kind-directory">directory<\/span>/);
        assert.match(config.text, /environments\/dev\.environment\.json/);
        assert.equal(missingRun.status, 404);
        assert.equal(missingProject.status, 404);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
// makes the package repository of the fixture configuration answer with the given versions, or fail, as long as the
// returned function has not been called
function repositoryAnswers(deployServer: DeployServer, versions: string[] | Error): () => void {
    const repository: PackageRepository | undefined = deployServer.packageRepositories.all()[0];

    if (repository === undefined) {
        throw new Error("the fixture configuration has no package repository");
    }

    const originalPackageVersions: PackageRepository["packageVersions"] = repository.packageVersions;

    repository.packageVersions = async (): Promise<string[]> => {
        if (versions instanceof Error) {
            throw versions;
        }

        return versions;
    };

    return () => {
        repository.packageVersions = originalPackageVersions;
    };
}

// =====================================================================================================================
async function packageRepositoriesAreListedWithTheirPackagesAndVersionsInTheApi(
    deployServer: DeployServer,
): Promise<void> {
    console.log("22. GET /api/package-repositories lists them with their packages, and versions only of those");

    const httpServer: HttpServer = await startedOnAFreePort(deployServer);
    const restore: () => void = repositoryAnswers(deployServer, ["1.0.0", "1.1.0", "2.0.0"]);

    try {
        const list: ApiAnswer = await get(httpServer, "/api/package-repositories");
        const base: string = `/api/package-repositories/${fixtureIdsModule.PACKAGE_REPOSITORY_ID}`;

        assert.equal(list.status, 200);
        assert.deepEqual(list.body, {
            packageRepositories: [
                {
                    id: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
                    name: "artifacts",
                    origin: origin("package-repositories/artifacts.package-repository.json"),
                    readme: null,
                    packages: [
                        {
                            name: "fixture-package",
                            usedBy: [
                                {
                                    project: {
                                        id: fixtureIdsModule.FIXTURE_PROJECT_ID,
                                        name: "Fixture Project",
                                    },
                                    alias: "app",
                                },
                            ],
                        },
                    ],
                },
            ],
        });

        // where the package repository is, and which variables hold its credentials, are not part of the response
        assert.doesNotMatch(list.text, /packrat\.invalid|FIXTURE_REPO/);
        assert.equal((await get(httpServer, base)).status, 200);

        const unknownAnswer: ApiAnswer = await get(
            httpServer,
            `/api/package-repositories/${fixtureIdsModule.UNKNOWN_PACKAGE_REPOSITORY_ID}`,
        );

        assert.equal(unknownAnswer.status, 404);
        assert.deepEqual((await get(httpServer, `${base}/packages/fixture-package/versions`)).body, {
            packageName: "fixture-package",
            versions: ["1.0.0", "1.1.0", "2.0.0"],
            latest: "2.0.0",
        });

        // a package that no project takes from it is not looked up, whatever it is called
        assert.equal((await get(httpServer, `${base}/packages/other-package/versions`)).status, 404);
        assert.equal((await get(httpServer, `${base}/packages/..%2F..%2Fsecret/versions`)).status, 404);

        // a package repository that cannot say is a bad gateway, and the message says why
        restore();

        const restoreBrokenRepository: () => void = repositoryAnswers(
            deployServer,
            new Error("artifacts is not reachable"),
        );
        const failedAnswer: ApiAnswer = await get(httpServer, `${base}/packages/fixture-package/versions`);

        restoreBrokenRepository();
        assert.equal(failedAnswer.status, 502);
        assert.deepEqual(failedAnswer.body, {
            error: "versions_unavailable",
            message: "artifacts is not reachable",
        });
    }
    finally {
        restore();
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function packageRepositoryPagesShowPackagesAndTheirVersions(deployServer: DeployServer): Promise<void> {
    console.log("23. the package repository pages list them, their packages, and the versions of a package");

    const httpServer: HttpServer = await startedWithTheUserInterface(deployServer);
    const restore: () => void = repositoryAnswers(deployServer, ["1.0.0", "1.1.0", "2.0.0"]);
    const base: string = `/package-repositories/${fixtureIdsModule.PACKAGE_REPOSITORY_ID}`;

    try {
        const list: ApiAnswer = await getPage(httpServer, "/package-repositories");
        const detail: ApiAnswer = await getPage(httpServer, base);
        const versions: ApiAnswer = await getPage(httpServer, `${base}/packages/fixture-package`);
        const project: ApiAnswer = await getPage(httpServer, `/projects/${fixtureIdsModule.FIXTURE_PROJECT_ID}`);
        const config: ApiAnswer = await getPage(httpServer, "/config");

        assert.equal(list.status, 200);
        assert.match(list.text, new RegExp(`<a href="${base}">artifacts</a>`));
        assert.match(list.text, /package-repositories\/artifacts\.package-repository\.json/);
        assert.match(list.text, /<a href="\/package-repositories" class="current">Package repositories<\/a>/);
        assert.match(detail.text, /<h1>artifacts<\/h1>/);
        assert.match(detail.text, new RegExp(`<a href="${base}/packages/fixture-package">fixture-package</a>`));
        assert.match(detail.text, /href="https:\/\/packrat\.invalid\/nuget-ui"/);
        assert.match(detail.text, /href="https:\/\/packrat\.invalid\/nuget-ui\/package\/fixture-package"/);
        assert.match(detail.text, /Fixture Project<\/a> <span class="muted">as app<\/span>/);

        // the versions come newest first, with the latest marked, and link directly to each version in PackRat
        assert.equal(versions.status, 200);
        assert.match(versions.text, /3 version\(s\), the newest first/);
        assert.ok(versions.text.indexOf("<td>2.0.0</td>") < versions.text.indexOf("<td>1.1.0</td>"));
        assert.ok(versions.text.indexOf("<td>1.1.0</td>") < versions.text.indexOf("<td>1.0.0</td>"));
        assert.match(versions.text, /<td>2\.0\.0<\/td><td><span class="badge success">latest<\/span><\/td>/);
        assert.match(
            versions.text,
            /href="https:\/\/packrat\.invalid\/nuget-ui\/package\/fixture-package\?version=2\.0\.0"/,
        );
        assert.doesNotMatch(versions.text, /<td>1\.1\.0<\/td><td><span class="badge success">/);

        // the project page and the config page lead to them
        assert.match(project.text, new RegExp(`<a href="${base}/packages/fixture-package">fixture-package</a>`));
        assert.match(project.text, /href="https:\/\/packrat\.invalid\/nuget-ui\/package\/fixture-package"/);
        assert.match(project.text, new RegExp(`<a href="${base}">artifacts</a>`));
        assert.match(config.text, /<td>package repository<\/td><td>artifacts<\/td>/);

        // a package repository that cannot say is shown as that, and a package that no project names is not found
        restore();

        const restoreBrokenRepository: () => void = repositoryAnswers(
            deployServer,
            new Error("artifacts is not reachable"),
        );
        const failedAnswer: ApiAnswer = await getPage(httpServer, `${base}/packages/fixture-package`);

        restoreBrokenRepository();
        assert.equal(failedAnswer.status, 200);
        assert.match(failedAnswer.text, /The versions could not be read: artifacts is not reachable/);
        assert.equal((await getPage(httpServer, `${base}/packages/other-package`)).status, 404);

        const missingAnswer: ApiAnswer = await getPage(httpServer, "/package-repositories/no-such-repository");

        assert.equal(missingAnswer.status, 404);
        assert.match(missingAnswer.text, /no package repository here/);
    }
    finally {
        restore();
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function packageCatalogGivesUpOnARepositoryThatDoesNotAnswer(deployServer: DeployServer): Promise<void> {
    console.log("24. a package repository that does not answer in time is a problem of the versions, not a failure");

    const repository: PackageRepository | undefined = deployServer.packageRepositories.all()[0];

    if (repository === undefined) {
        throw new Error("the fixture configuration has no package repository");
    }

    const originalPackageVersions: PackageRepository["packageVersions"] = repository.packageVersions;
    const impatientPackageCatalog: PackageCatalog = new PackageCatalog(deployServer, 30);

    repository.packageVersions = (): Promise<string[]> => new Promise(() => { });

    try {
        const result: PackageVersions = await impatientPackageCatalog.versionsOf(repository, "fixture-package");

        assert.deepEqual(result.versions, []);
        assert.equal(result.latest, null);
        assert.equal(result.problem, "artifacts did not answer in time.");
    }
    finally {
        repository.packageVersions = originalPackageVersions;
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function boardAndTargetDetailPagesShowInventoryAndHistory(
    deployServer: DeployServer,
    seededRuns: SeededRuns,
): Promise<void> {
    console.log("25. GET /board shows the release matrix, and GET /targets/{id} shows inventory and history without ssh details");

    const httpServer: HttpServer = await startedWithTheUserInterface(deployServer);

    try {
        const board: ApiAnswer = await getPage(httpServer, "/board");
        const webTargetId: string = deployServer.automationServer.targets.getByName("web-1").id;
        const targetDetail: ApiAnswer = await getPage(httpServer, `/targets/${webTargetId}`);
        const missingTarget: ApiAnswer = await getPage(httpServer, "/targets/no-such-target");

        assert.equal(board.status, 200);
        assert.match(board.text, /<h1>Release board<\/h1>/);
        assert.match(board.text, /data-board-result-count/);
        assert.match(board.text, /Behind latest <span class="board-pill-count/);
        assert.match(board.text, /data-board-controls/);
        assert.match(board.text, /data-board-filter="needs-deploy"/);
        assert.match(board.text, /<span>Latest release<\/span>/);
        assert.match(board.text, /<span>Last successful deployment<\/span>/);
        assert.match(board.text, /<span>Latest activity<\/span>/);
        assert.match(board.text, /Fixture Project/);
        assert.match(board.text, /9\.9\.9/);
        assert.match(board.text, new RegExp(`href="/deployments/${seededRuns.succeededDeploymentId}"`));
        assert.match(board.text, /class="board-slot-heading board-slot-spacer"/);
        assert.match(board.text, /class="board-release-entry status-/);
        assert.match(board.text, /class="board-environment-entry status-success"/);
        assert.match(board.text, /class="board-environment-release board-slot-version"/);
        assert.match(board.text, /class="board-activity-entry status-/);
        assert.doesNotMatch(board.text, /<span class="badge success">current<\/span>/);
        assert.doesNotMatch(board.text, /class="board-activity-status"/);
        assert.doesNotMatch(board.text, /class="board-more-menu"/);
        assert.doesNotMatch(board.text, /class="board-proj-actions"/);
        assert.doesNotMatch(board.text, /Recent deployments/);

        // a brand-new release with zero deployments gets status-new, then status-failure on a failed rollout, and
        // status-success once a deployment of that release succeeds
        const releaseTime: Date = new Date(Date.UTC(2029, 0, 1, 12, 0));
        await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            ReleaseRecord.create(
                entityManager,
                {
                    id: "board-border-release-new",
                    projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                    version: "99.0.0-new",
                    createdAt: releaseTime,
                    createdBy: "actor-1",
                    createdByName: "Alice",
                    note: null,
                    configHash: "",
                    packages: [],
                },
            );
        });

        try {
            const boardWithNewRelease: ApiAnswer = await getPage(httpServer, "/board");
            assert.match(boardWithNewRelease.text, /class="board-release-entry status-new"/);

            await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
                const failedAttempt: DeploymentRecord = DeploymentRecord.create(
                    entityManager,
                    {
                        id: "board-border-deploy-fail",
                        releaseId: "board-border-release-new",
                        processRunId: "board-border-run-fail",
                        projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                        stage: "dev",
                        source: "api",
                        requestedBy: "actor-1",
                        requestedByName: "Alice",
                        requestedAt: new Date(Date.UTC(2029, 0, 1, 12, 5)),
                    },
                );
                failedAttempt.fail("boom", new Date(Date.UTC(2029, 0, 1, 12, 6)));
            });

            const boardWithFailedRelease: ApiAnswer = await getPage(httpServer, "/board");
            assert.match(boardWithFailedRelease.text, /class="board-release-entry status-failure"/);
            // the prior successful deployment on Dev keeps its green border in Last successful deployment
            assert.match(boardWithFailedRelease.text, /class="board-environment-entry status-success"/);

            await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
                const succeededRetry: DeploymentRecord = DeploymentRecord.create(
                    entityManager,
                    {
                        id: "board-border-deploy-ok",
                        releaseId: "board-border-release-new",
                        processRunId: "board-border-run-ok",
                        projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                        environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                        stage: "dev",
                        source: "api",
                        requestedBy: "actor-1",
                        requestedByName: "Alice",
                        requestedAt: new Date(Date.UTC(2029, 0, 1, 12, 10)),
                    },
                );
                succeededRetry.succeed(new Date(Date.UTC(2029, 0, 1, 12, 11)));
            });

            const boardWithSucceededRelease: ApiAnswer = await getPage(httpServer, "/board");
            assert.match(boardWithSucceededRelease.text, /class="board-release-entry status-success"/);
        }
        finally {
            await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
                await entityManager.nativeDelete(DeploymentRecord, { releaseId: "board-border-release-new" });
                await entityManager.nativeDelete(ReleaseRecord, { id: "board-border-release-new" });
            });
        }

        assert.equal(targetDetail.status, 200);
        assert.match(targetDetail.text, /<h1>web-1<\/h1>/);
        assert.match(targetDetail.text, /Deployed inventory/);
        assert.match(targetDetail.text, /Deployment history/);
        assert.doesNotMatch(targetDetail.text, /web-1\.example|deploy@/);
        assert.equal(missingTarget.status, 404);
        assert.match(missingTarget.text, /There is no target here\./);
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// =====================================================================================================================
async function historyPagesArePaginatedAndSearched(deployServer: DeployServer): Promise<void> {
    console.log("26. releases, deployments, and process runs are paginated and searched on the server");

    const process: Process<unknown> = deployServer.automationServer.processes.getById(
        fixtureIdsModule.FIXTURE_PROCESS_ID,
    );

    await deployServer.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
        for (let index: number = 0; index < 30; index++) {
            const requestedAt: Date = new Date(Date.UTC(2026, 5, 1, 0, index));
            const endedAt: Date = new Date(Date.UTC(2026, 5, 1, 1, index));
            const releaseId: string = `pagination-release-${index}`;
            const runId: string = `pagination-run-${index}`;
            const deploymentId: string = `pagination-deployment-${index}`;
            const version: string = index === 29 ? "find-me-release" : `pagination-${index}`;
            const packageName: string = index === 29 ? "unique-search-package" : "ordinary-package";

            ReleaseRecord.create(
                entityManager,
                {
                    id: releaseId,
                    projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                    version,
                    createdAt: requestedAt,
                    createdBy: "pagination-user",
                    createdByName: "Pagination User",
                    note: null,
                    configHash: "",
                    packages: [
                        {
                            alias: "app",
                            packageName,
                            packageRepositoryId: fixtureIdsModule.PACKAGE_REPOSITORY_ID,
                            packageVersion: version,
                        },
                    ],
                },
            );
            const processRun: ProcessRun = ProcessRun.create(
                entityManager,
                {
                    runId,
                    startedAt: requestedAt,
                    process,
                    source: "pagination-source",
                    requestedBy: "pagination-user",
                    requestedByName: "Pagination User",
                    requestedAt,
                    labels: {},
                    logDirectory: "",
                },
            );
            processRun.succeed(endedAt);
            const deployment: DeploymentRecord = DeploymentRecord.create(
                entityManager,
                {
                    id: deploymentId,
                    releaseId,
                    processRunId: runId,
                    projectId: fixtureIdsModule.FIXTURE_PROJECT_ID,
                    environmentId: fixtureIdsModule.DEV_ENVIRONMENT_ID,
                    stage: "dev",
                    source: "pagination-source",
                    requestedBy: "pagination-user",
                    requestedByName: "Pagination User",
                    requestedAt,
                },
            );
            deployment.succeed(endedAt);
        }
    });

    const httpServer: HttpServer = await startedWithTheUserInterface(deployServer);

    try {
        const releasesSecond: ApiAnswer = await getPage(httpServer, "/releases?page=2&pageSize=25");
        const deploymentsSecond: ApiAnswer = await getPage(httpServer, "/deployments?page=2&pageSize=25");
        const runsSecond: ApiAnswer = await getPage(httpServer, "/process-runs?page=2&pageSize=25");
        const releasesBeyondEnd: ApiAnswer = await getPage(httpServer, "/releases?page=999&pageSize=25");
        const releaseSearch: ApiAnswer = await getPage(httpServer, "/releases?q=find-me-release");
        const deploymentSearch: ApiAnswer = await getPage(httpServer, "/deployments?q=find-me-release");
        const runSearch: ApiAnswer = await getPage(httpServer, "/process-runs?q=Seeded+process");
        const filteredSecond: ApiAnswer = await getPage(
            httpServer,
            `/releases?projectId=${fixtureIdsModule.FIXTURE_PROJECT_ID}&page=2&pageSize=25`,
        );

        assert.equal(releasesSecond.status, 200);
        assert.match(releasesSecond.text, /Showing 26–31 of 31/);
        assert.match(releasesSecond.text, /aria-current="page">2<\/a>/);
        assert.doesNotMatch(releasesSecond.text, /find-me-release/);
        assert.match(deploymentsSecond.text, /Showing 26–32 of 32/);
        assert.match(deploymentsSecond.text, /aria-current="page">2<\/a>/);
        assert.match(runsSecond.text, /Showing 26–31 of 31/);
        assert.match(runsSecond.text, /aria-current="page">2<\/a>/);
        assert.match(releasesBeyondEnd.text, /Showing 26–31 of 31/);
        assert.match(releasesBeyondEnd.text, /aria-current="page">2<\/a>/);

        assert.match(releaseSearch.text, /find-me-release/);
        assert.match(releaseSearch.text, /unique-search-package/);
        assert.doesNotMatch(releaseSearch.text, /ordinary-package/);
        assert.match(deploymentSearch.text, /find-me-release/);
        assert.doesNotMatch(deploymentSearch.text, /pagination-deployment-0</);
        assert.match(runSearch.text, /Seeded process/);
        assert.doesNotMatch(runSearch.text, /pagination-source/);
        assert.match(
            filteredSecond.text,
            new RegExp(
                `href="/releases\\?projectId=${fixtureIdsModule.FIXTURE_PROJECT_ID}&amp;page=1&amp;pageSize=25"`,
            ),
        );
    }
    finally {
        await httpServer.stop();
    }

    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
