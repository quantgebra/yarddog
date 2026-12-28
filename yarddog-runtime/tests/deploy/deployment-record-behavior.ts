import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import { MemoryDatabase } from "@quantgebra/yarddog-runtime/tests/support/MemoryDatabase.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import type { DeploymentRecordInput } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: MemoryDatabase = await MemoryDatabase.open();

    try {
        const entityManager: EntityManager = database.entityManager();

        await releaseIsFoundByProjectAndVersionWithItsPackages(entityManager);
        await savingADeploymentAgainUpdatesIt(database, entityManager);
        await latestSuccessfulReleaseIgnoresFailuresAndRunningDeployments(entityManager);
        await succeededStagesAreThoseOfSuccessfulDeploymentsOfTheRelease(entityManager);
    }
    finally {
        await database.close();
    }

    console.log("All deployment record repository scenarios passed.");
}

// =====================================================================================================================
// a release with two packages, made and stored in a transaction of its own
async function storedRelease(
    entityManager: EntityManager,
    id: string,
    projectId: string,
    version: string,
): Promise<ReleaseRecord> {
    const result: ReleaseRecord = await entityManager.transactional(
        (inner: EntityManager) => ReleaseRecord.create(
            inner,
            {
                id,
                projectId,
                version,
                createdAt: new Date("2026-01-01T00:00:00.000Z"),
                createdBy: "user-1",
                createdByName: "User One",
                note: null,
                configHash: "",
                packages: [
                    {
                        alias: "app",
                        packageName: "site",
                        packageRepositoryId: "repository-1",
                        packageVersion: version,
                    },
                    {
                        alias: "database",
                        packageName: "site-schema",
                        packageRepositoryId: "repository-1",
                        packageVersion: `${version}-schema`,
                    },
                ],
            },
        ),
    );

    return result;
}

// =====================================================================================================================
// what a deployment of the release to the environment is made of
function deployment(
    id: string,
    releaseId: string,
    environmentId: string,
    stage: string = environmentId,
): DeploymentRecordInput {
    const result: DeploymentRecordInput = {
        id,
        releaseId,
        processRunId: `run-of-${id}`,
        projectId: "project-1",
        environmentId,
        stage,
        source: "test",
        requestedBy: "user-1",
        requestedByName: "User One",
        requestedAt: new Date("2026-01-01T00:00:00.000Z"),
    };

    return result;
}

// =====================================================================================================================
// makes the record of a deployment and changes it as the change says, in one transaction
async function storedDeployment(
    entityManager: EntityManager,
    input: DeploymentRecordInput,
    change: (record: DeploymentRecord) => void = () => {},
): Promise<void> {
    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        change(DeploymentRecord.create(inner, input));
    });
}

// =====================================================================================================================
async function releaseIsFoundByProjectAndVersionWithItsPackages(
    entityManager: EntityManager,
): Promise<void> {
    console.log("1. a release is found by its project and version, and only by those, with a version of each package");

    await storedRelease(entityManager, "release-1", "project-1", "1.0.0");

    const foundRelease: ReleaseRecord | null = await ReleaseRecord.findByProjectAndVersion(
        entityManager.fork(),
        "project-1",
        "1.0.0",
    );

    assert.ok(foundRelease instanceof ReleaseRecord);
    assert.equal(foundRelease.id, "release-1");
    assert.equal(foundRelease.createdAt.toISOString(), "2026-01-01T00:00:00.000Z");
    assert.deepEqual(
        foundRelease.packages.map((item) => [item.alias, item.packageName, item.packageVersion]),
        [
            ["app", "site", "1.0.0"],
            ["database", "site-schema", "1.0.0-schema"],
        ],
    );
    assert.equal(foundRelease.packageVersionOf("database"), "1.0.0-schema");
    assert.equal(foundRelease.packageVersionOf("other"), undefined);
    assert.deepEqual((await ReleaseRecord.findById(entityManager.fork(), "release-1"))?.packages.length, 2);
    assert.equal(await ReleaseRecord.findByProjectAndVersion(entityManager.fork(), "project-1", "2.0.0"), null);
    assert.equal(await ReleaseRecord.findByProjectAndVersion(entityManager.fork(), "project-2", "1.0.0"), null);
    console.log("PASS\n");
}

// =====================================================================================================================
async function savingADeploymentAgainUpdatesIt(
    database: MemoryDatabase,
    entityManager: EntityManager,
): Promise<void> {
    console.log("2. a deployment that is changed after it was recorded is updated, not added");

    await storedDeployment(entityManager, deployment("deployment-1", "release-1", "dev"));
    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        const record: DeploymentRecord | null = await DeploymentRecord.findById(inner, "deployment-1");

        record?.fail(new Error("it broke"), new Date("2026-01-01T00:01:00.000Z"));
    });

    const rows: DeploymentRecord[] = await database.entityManager().fork().find(
        DeploymentRecord,
        { id: "deployment-1" },
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.status, "failure");
    assert.equal(rows[0]?.errorMessage, "it broke");
    assert.equal(rows[0]?.endedAt?.toISOString(), "2026-01-01T00:01:00.000Z");

    // the files that ran and the environment it went to are kept, and what is not given is empty
    assert.equal(rows[0]?.configHash, "");
    assert.equal(rows[0]?.isCurrentConfigUsed, false);
    assert.equal(rows[0]?.environmentHash, "");

    await storedDeployment(
        entityManager,
        {
            id: "deployment-pinned",
            releaseId: "release-1",
            processRunId: "run-of-pinned",
            projectId: "project-1",
            environmentId: "dev",
            stage: "dev",
            source: "test",
            requestedBy: "user-1",
            requestedByName: "User One",
            requestedAt: new Date("2026-01-01T00:00:00.000Z"),
            configHash: "c".repeat(64),
            isCurrentConfigUsed: true,
            environmentHash: "e".repeat(64),
        },
    );

    const storedRecord: DeploymentRecord | null = await DeploymentRecord.findById(
        entityManager.fork(),
        "deployment-pinned",
    );

    assert.equal(storedRecord?.configHash, "c".repeat(64));
    assert.equal(storedRecord?.isCurrentConfigUsed, true);
    assert.equal(storedRecord?.environmentHash, "e".repeat(64));
    console.log("PASS\n");
}

// =====================================================================================================================
async function latestSuccessfulReleaseIgnoresFailuresAndRunningDeployments(
    entityManager: EntityManager,
): Promise<void> {
    console.log("3. the latest successful release skips failed and running deployments and other environments");

    await storedRelease(entityManager, "release-2", "project-1", "2.0.0");

    await storedDeployment(
        entityManager,
        deployment("deployment-older", "release-1", "test"),
        (record: DeploymentRecord) => record.succeed(new Date("2026-02-01T00:00:00.000Z")),
    );
    await storedDeployment(
        entityManager,
        deployment("deployment-newer", "release-2", "test"),
        (record: DeploymentRecord) => record.succeed(new Date("2026-03-01T00:00:00.000Z")),
    );
    await storedDeployment(
        entityManager,
        {
            ...deployment("deployment-failed", "release-1", "test"),
            requestedAt: new Date("2026-04-01T00:00:00.000Z"),
        },
        (record: DeploymentRecord) => record.fail(new Error("later but failed"), new Date("2026-04-01T00:00:00.000Z")),
    );
    await storedDeployment(entityManager, deployment("deployment-running", "release-1", "test"));

    assert.equal(
        (await ReleaseRecord.findLatestSuccessful(entityManager.fork(), "project-1", "test"))?.id,
        "release-2",
    );
    assert.equal(await ReleaseRecord.findLatestSuccessful(entityManager.fork(), "project-1", "never-deployed"), null);
    assert.equal(await ReleaseRecord.findLatestSuccessful(entityManager.fork(), "project-2", "test"), null);

    const latestAttempts: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
        entityManager.fork(),
        ["project-1"],
    );
    const latestSuccesses: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
        entityManager.fork(),
        ["project-1"],
        "success",
    );

    assert.equal(latestAttempts.find((record) => record.environmentId === "test")?.id, "deployment-failed");
    assert.equal(latestSuccesses.find((record) => record.environmentId === "test")?.id, "deployment-newer");
    console.log("PASS\n");
}

// =====================================================================================================================
async function succeededStagesAreThoseOfSuccessfulDeploymentsOfTheRelease(
    entityManager: EntityManager,
): Promise<void> {
    console.log("4. the stages a release succeeded in are those of its successful deployments, and no others");

    await storedRelease(entityManager, "release-3", "project-1", "3.0.0");
    await storedRelease(entityManager, "release-4", "project-1", "4.0.0");

    await storedDeployment(
        entityManager,
        deployment("deployment-dev", "release-3", "environment-a", "dev"),
        (record: DeploymentRecord) => record.succeed(new Date()),
    );
    await storedDeployment(
        entityManager,
        deployment("deployment-prod", "release-3", "environment-b", "prod"),
        (record: DeploymentRecord) => record.fail(new Error("it failed"), new Date()),
    );
    await storedDeployment(entityManager, deployment("deployment-canary", "release-3", "environment-c", "canary"));

    assert.deepEqual([...await DeploymentRecord.succeededStages(entityManager.fork(), "release-3")], ["dev"]);
    assert.deepEqual([...await DeploymentRecord.succeededStages(entityManager.fork(), "release-4")], []);
    assert.deepEqual([...await DeploymentRecord.succeededStages(entityManager.fork(), "release-unknown")], []);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
