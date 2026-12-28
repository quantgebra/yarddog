import { test } from "vitest";
import * as assert from "node:assert/strict";
import type { EntityManager } from "@mikro-orm/core";
import * as path from "node:path";
import type { ConfigRepository } from "@quantgebra/workdog-config/core/config-directory.js";
import type { ConfigOrigin } from "@quantgebra/workdog-runtime/git/config-origin.js";
import { ConfigRepositorySync } from "@quantgebra/workdog-runtime/git/config-repository-sync.js";
import type { ConfigurationReloader } from "@quantgebra/workdog-runtime/git/configuration-reloader.js";
import { ConfigRepositoryBuilder } from "@quantgebra/workdog-runtime/records/config-repository-builder.js";
import { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import type { ConfigRepositoryState } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import { ConfigDirectory } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigFileKind } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { AnyConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import { MemoryDatabase } from "@quantgebra/yarddog-runtime/tests/support/MemoryDatabase.ts";

// =====================================================================================================================
// what the sync asked the server to put in use, and what a configuration that is valid reports
class RecordingReloader implements ConfigurationReloader<ConfigFileKind, ConfigurationReport> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the config repositories of each configuration that was asked for, by their names
    public readonly askedRepositoryNames: string[][] = [];

    // -----------------------------------------------------------------------------------------------------------------
    public async reload(repositories: AnyConfigRepositories, origins: ConfigOrigin[]): Promise<ConfigurationReport> {
        const normalized: ConfigRepositories = ConfigRepositories.fromAny(repositories);
        this.askedRepositoryNames.push(normalized.all().map((repository) => repository.name));

        return {
            targetCount: 0,
            packageRepositoryCount: 0,
            actionRepositoryCount: 0,
            actionCount: 0,
            processCount: 0,
            environmentCount: origins.length,
            pipelineCount: 0,
            projectCount: 0,
            problems: [],
        };
    }
}

// =====================================================================================================================

// =====================================================================================================================
// a config repository as it is built, which the configuration is read from and a record can be made of
function record(id: string, name: string, overrides: Partial<ConfigRepositoryState> = {}): ConfigRepositoryBuilder {
    const madeConfigRepositoryBuilder: ConfigRepositoryBuilder = new ConfigRepositoryBuilder({
        id,
        name,
        type: "directory",
        location: `/config/${name}`,
        path: "",
        ref: "",
        credential: "none",
        sshKey: "",
        pollMinutes: 0,
        createdAt: new Date(),
        createdBy: "test",
    });

    return Object.assign(madeConfigRepositoryBuilder, overrides);
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const database: MemoryDatabase = await MemoryDatabase.open();

    try {
        const entityManager: EntityManager = database.entityManager();
        const reloader: RecordingReloader = new RecordingReloader();
        const configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport> =
            new ConfigRepositorySync<ConfigFileKind, ConfigurationReport>(reloader, null, ConfigDirectory.KINDS);

        definitionsBecomeRepositoriesAndOriginsExceptGitOnesThatWereNotReadYet(configRepositorySync);
        await aServerWithNoDefinitionsStartsWithTheListAndKeepsItsOwnAfterwards(configRepositorySync, entityManager);
        await reloadingAsksForTheConfigurationThatTheDefinitionsMake(configRepositorySync, entityManager, reloader);
        onlyGitRepositoriesSetToBeReadAgainAreDueOnceTheirIntervalPassed(configRepositorySync);
        copiesOfARecordCanBeChangedWithoutChangingTheOriginal();
    }
    finally {
        await database.close();
    }

    console.log("All config repository sync scenarios passed.");
}

// =====================================================================================================================
function definitionsBecomeRepositoriesAndOriginsExceptGitOnesThatWereNotReadYet(
    configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport>,
): void {
    console.log("1. definitions become the repositories and origins of a configuration, without unread git ones");

    const records: ConfigRepositoryBuilder[] = [
        record("id-dir", "shared", {
            path: "resources/shared",
        }),
        record("id-git", "team", {
            type: "git",
            location: "https://example.test/team.git",
            path: "resources/team",
            ref: "main",
            commit: "abc123",
            checkoutPath: "/data/git/id-git/abc123",
        }),
        record("id-unread", "later", {
            type: "git",
            location: "https://example.test/later.git",
        }),
    ];
    const repositories: ConfigRepository<ConfigFileKind>[] = configRepositorySync.repositoriesOf(records).all();

    assert.deepEqual(repositories.map((item) => [item.id, item.name, item.type, item.root]), [
        ["id-dir", "shared", "directory", "/config/shared/resources/shared"],
        ["id-git", "team", "git", "/data/git/id-git/abc123/resources/team"],
    ]);
    assert.deepEqual(configRepositorySync.originsOf(records), [
        {
            repository: "shared",
            type: "directory",
            location: "/config/shared",
            path: "resources/shared",
            ref: "",
            commit: "",
        },
        {
            repository: "team",
            type: "git",
            location: "https://example.test/team.git",
            path: "resources/team",
            ref: "main",
            commit: "abc123",
        },
    ]);
    console.log("PASS\n");
}

// =====================================================================================================================
async function aServerWithNoDefinitionsStartsWithTheListAndKeepsItsOwnAfterwards(
    configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport>,
    entityManager: EntityManager,
): Promise<void> {
    console.log("2. a server with no definitions starts with the list it was given, and keeps its own after");

    const list: ConfigRepositories = ConfigRepositories.fromDirectory(path.resolve("some", "folder"));

    const importInto: (into: ConfigRepositories) => Promise<number> = async (into: ConfigRepositories) =>
        entityManager.transactional(
            (inner: EntityManager) => configRepositorySync.importFrom(inner, into.toWorkDogRepositories()),
        );

    assert.equal(await importInto(list), 1);

    const importedConfigRepositories: ConfigRepositoryRecord[] = await ConfigRepositoryRecord.listAll(
        entityManager.fork(),
    );

    assert.deepEqual(importedConfigRepositories.map((item) => [item.name, item.type, item.location, item.path]), [
        ["folder", "directory", path.resolve("some", "folder"), ""],
    ]);
    assert.equal(await importInto(ConfigRepositories.fromDirectory(path.resolve("another"))), 0);
    assert.equal((await ConfigRepositoryRecord.listAll(entityManager.fork())).length, 1);
    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        const madeConfigRepository: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(
            inner,
            importedConfigRepositories[0]?.id ?? "",
        );

        madeConfigRepository?.delete(inner);
    });
    console.log("PASS\n");
}

// =====================================================================================================================
async function reloadingAsksForTheConfigurationThatTheDefinitionsMake(
    configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport>,
    entityManager: EntityManager,
    reloader: RecordingReloader,
): Promise<void> {
    console.log("3. reloading asks for the configuration that the definitions make, and says how it went");

    await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
        record("id-b", "beta").create(inner);
        record("id-a", "alpha").create(inner);
    });

    const definitions: ConfigRepositoryRecord[] = await ConfigRepositoryRecord.listAll(entityManager.fork());
    const report: ConfigurationReport = await configRepositorySync.reloadFrom(definitions);

    assert.deepEqual(reloader.askedRepositoryNames.at(-1), ["alpha", "beta"]);
    assert.equal(report.environmentCount, 2);
    assert.deepEqual(report.problems, []);
    console.log("PASS\n");
}

// =====================================================================================================================
function onlyGitRepositoriesSetToBeReadAgainAreDueOnceTheirIntervalPassed(
    configRepositorySync: ConfigRepositorySync<ConfigFileKind, ConfigurationReport>,
): void {
    console.log("4. only a git repository set to be read again is due, and only once its interval has passed");

    const readAt: Date = new Date("2026-01-01T10:00:00Z");
    const polledConfigRepositoryBuilder: ConfigRepositoryBuilder = record("id-git", "team", {
        type: "git",
        pollMinutes: 5,
        syncedAt: readAt,
    });
    const unpolledConfigRepositoryBuilder: ConfigRepositoryBuilder = record("id-still", "still", {
        type: "git",
        pollMinutes: 0,
        syncedAt: readAt,
    });
    const folder: ConfigRepositoryBuilder = record("id-folder", "folder", {
        pollMinutes: 5,
        syncedAt: readAt,
    });
    const timeLater: (minutes: number) => Date = (minutes: number) => new Date(readAt.getTime() + minutes * 60000);

    assert.equal(configRepositorySync.isDue(polledConfigRepositoryBuilder, timeLater(4)), false);
    assert.equal(configRepositorySync.isDue(polledConfigRepositoryBuilder, timeLater(5)), true);
    assert.equal(configRepositorySync.isDue(unpolledConfigRepositoryBuilder, timeLater(600)), false);
    assert.equal(configRepositorySync.isDue(folder, timeLater(600)), false);
    console.log("PASS\n");
}

// =====================================================================================================================
function copiesOfARecordCanBeChangedWithoutChangingTheOriginal(): void {
    console.log("5. a copy of a builder can be changed without changing the builder that it was copied from");

    const originalConfigRepositoryBuilder: ConfigRepositoryBuilder = record("id-1", "team", {
        path: "resources",
        commit: "c1",
        checkoutPath: "/data/c1",
        fetchedCommit: "c2",
        syncState: "ok",
    });
    const copy: ConfigRepositoryBuilder = originalConfigRepositoryBuilder.copy();

    copy.commit = "c3";
    copy.name = "renamed";

    assert.equal(originalConfigRepositoryBuilder.commit, "c1");
    assert.equal(originalConfigRepositoryBuilder.name, "team");
    assert.deepEqual(
        [copy.id, copy.path, copy.checkoutPath, copy.fetchedCommit, copy.syncState],
        ["id-1", "resources", "/data/c1", "c2", "ok"],
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
