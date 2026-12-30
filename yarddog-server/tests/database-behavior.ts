import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EntityManager } from "@mikro-orm/core";
import { LoginSessionRecord } from "@quantgebra/barnowl-auth/LoginSessionRecord.js";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { StepRun } from "@quantgebra/workdog-runtime/records/step-run.js";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/records/ConfigBlobRecord.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import { Database } from "@quantgebra/yarddog-server/server/Database.ts";

test("Database identifies PostgreSQL URLs, refuses unknown URL schemes, and opens SQLite WAL files securely", async () => {
    assert.equal(Database.isPostgresUrl("postgres://user:pass@localhost:5432/yarddog"), true);
    assert.equal(Database.isPostgresUrl("postgresql://user:pass@localhost:5432/yarddog"), true);
    assert.equal(Database.isPostgresUrl(":memory:"), false);
    assert.equal(Database.isPostgresUrl("/data/yarddog.sqlite"), false);

    await assert.rejects(
        () => Database.open("mysql://localhost:3306/yarddog"),
        /unsupported database URL "mysql:\/\/localhost:3306\/yarddog"/,
    );

    const tempDir: string = await fs.mkdtemp(path.join(os.tmpdir(), "yd-db-sqlite-"));
    const sqliteFile: string = path.join(tempDir, "yarddog.sqlite");

    try {
        const database: Database = await Database.open(sqliteFile);

        try {
            assert.equal(database.isSqlite(), true);
            assert.equal(database.isPostgres(), false);
            await verifyBlobAndRecordRoundTrip(database.entityManager());
        }
        finally {
            await database.close();
        }

        const mode: number = (await fs.stat(sqliteFile)).mode & 0o077;
        assert.equal(mode, 0);

        // reopening an existing database runs schema update in safe mode and preserves unrelated tables and columns
        const firstOpen: Database = await Database.open(sqliteFile);

        try {
            await firstOpen.entityManager().getConnection().execute(
                "CREATE TABLE custom_operator_notes (id TEXT PRIMARY KEY, note TEXT NOT NULL)",
            );
            await firstOpen.entityManager().getConnection().execute(
                "INSERT INTO custom_operator_notes (id, note) VALUES ('n1', 'keep me')",
            );
        }
        finally {
            await firstOpen.close();
        }

        const secondOpen: Database = await Database.open(sqliteFile);

        try {
            const rows: { note: string }[] = await secondOpen.entityManager().getConnection().execute(
                "SELECT note FROM custom_operator_notes WHERE id = 'n1'",
            );
            assert.deepEqual(rows, [{ note: "keep me" }]);
        }
        finally {
            await secondOpen.close();
        }
    }
    finally {
        await fs.rm(tempDir, { recursive: true, force: true });
    }
});

test("Database persists blobs, releases, window queries, and users on SQLite and TEST_DATABASE_URL PostgreSQL", async () => {
    const testDatabaseUrl: string = process.env.TEST_DATABASE_URL?.trim() ?? "";
    const databaseA: Database = await Database.open(":memory:");
    const databaseB: Database = await Database.open(":memory:");

    try {
        if (testDatabaseUrl !== "") {
            assert.equal(databaseA.isPostgres(), true);
            assert.equal(databaseB.isPostgres(), true);
        }
        else {
            assert.equal(databaseA.isSqlite(), true);
            assert.equal(databaseB.isSqlite(), true);
        }

        await verifyBlobAndRecordRoundTrip(databaseA.entityManager());

        // concurrent ":memory:" instances stay completely isolated even when backed by TEST_DATABASE_URL
        const releasesInB: ReleaseRecord[] = await databaseB.entityManager().fork().find(ReleaseRecord, {});
        assert.equal(releasesInB.length, 0);
    }
    finally {
        await databaseA.close();
        await databaseB.close();
    }

    // when TEST_DATABASE_URL is set, also test opening an explicit postgres:// connection URL and reopening it
    if (testDatabaseUrl !== "") {
        const directSchema: string = `yd_direct_${crypto.randomUUID().replaceAll("-", "")}`;
        const directUrl: URL = new URL(testDatabaseUrl);
        directUrl.searchParams.set("schema", directSchema);
        const directFirst: Database = await Database.open(directUrl.toString());

        try {
            assert.equal(directFirst.isPostgres(), true);
            await verifyBlobAndRecordRoundTrip(directFirst.entityManager());
        }
        finally {
            await directFirst.close();
        }

        const directSecond: Database = await Database.open(directUrl.toString());

        try {
            const existingCount: number = await directSecond.entityManager().fork().count(ReleaseRecord, {});
            assert.equal(existingCount, 1);
        }
        finally {
            await directSecond.entityManager().getConnection().execute(
                `DROP SCHEMA IF EXISTS "${directSchema}" CASCADE`,
            );
            await directSecond.close();
        }
    }
});

test(
    "opening a SQLite database with pre-0.1.0 app_login_session rows upgrades cleanly and preserves existing users",
    upgradesLegacyAppLoginSessionTableWithoutFailingOnMissingId,
);

test(
    "opening a 0.1.x SQLite database with existing step_run rows backfills step_run.outputs cleanly",
    upgradesLegacyStepRunTableWithoutFailingOnMissingOutputs,
);

// =====================================================================================================================
// exercises binary ConfigBlobRecord bytea/blob storage, ReleaseRecord/DeploymentRecord window SQL, and UserRecord
async function verifyBlobAndRecordRoundTrip(rootEm: EntityManager): Promise<void> {
    const binaryPayload: Buffer = Buffer.concat([
        Buffer.from([0x00, 0xff, 0x10, 0x42, 0x7f, 0x80, 0xfe]),
        crypto.randomBytes(8),
    ]);
    const sha256: string = crypto.createHash("sha256").update(binaryPayload).digest("hex");
    const releaseId: string = crypto.randomUUID();
    const deploymentId: string = crypto.randomUUID();
    const projectId: string = crypto.randomUUID();
    const environmentId: string = crypto.randomUUID();
    const userId: string = crypto.randomUUID();
    const username: string = `user_${crypto.randomUUID().slice(0, 8)}`;
    const now: Date = new Date();

    await rootEm.fork().transactional(async (em: EntityManager): Promise<void> => {
        ConfigBlobRecord.create(em, {
            sha256,
            size: binaryPayload.length,
            content: binaryPayload,
        });
        ReleaseRecord.create(em, {
            id: releaseId,
            projectId,
            version: "1.2.3",
            createdAt: now,
            createdBy: "actor-1",
            createdByName: "Alice",
            note: "Postgres + SQLite round-trip",
            configHash: sha256,
            configOrigins: [
                {
                    repository: "main-config",
                    type: "git",
                    location: "https://github.com/quantgebra/yarddog.git",
                    ref: "main",
                    commit: "abc1234",
                },
            ],
            packages: [
                {
                    alias: "app",
                    packageName: "quantgebra/packrat",
                    packageRepositoryId: crypto.randomUUID(),
                    packageVersion: "1.2.3",
                    packageDigest: `sha256:${sha256}`,
                },
            ],
        });
        DeploymentRecord.create(em, {
            id: deploymentId,
            releaseId,
            processRunId: "run-1",
            projectId,
            environmentId,
            stage: "development",
            source: "api",
            requestedBy: "actor-1",
            requestedByName: "Alice",
            note: "Initial deployment",
            requestedAt: now,
            isOutOfOrder: false,
            configHash: sha256,
            isCurrentConfigUsed: false,
            environmentHash: sha256,
            configOrigins: null,
        });
        UserRecord.create(em, {
            id: userId,
            issuer: UserRecord.LOCAL_ISSUER,
            subject: username,
            username,
            displayName: "Alice Example",
            email: "alice@example.com",
            isDisabled: false,
            createdAt: now,
        });
    });

    const loadedContent: Buffer | null = await ConfigBlobRecord.contentOf(rootEm.fork(), sha256);
    assert.ok(loadedContent !== null && Buffer.isBuffer(loadedContent));
    assert.deepEqual(loadedContent, binaryPayload);

    const latestReleases: Map<string, ReleaseRecord> = await ReleaseRecord.listLatestByProjects(
        rootEm.fork(),
        [projectId],
    );
    assert.equal(latestReleases.get(projectId)?.id, releaseId);
    assert.equal(latestReleases.get(projectId)?.packages[0]?.packageDigest, `sha256:${sha256}`);

    const latestDeployments: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
        rootEm.fork(),
        [projectId],
    );
    assert.equal(latestDeployments.length, 1);
    assert.equal(latestDeployments[0]?.id, deploymentId);

    const loadedUser: UserRecord | null = await UserRecord.findByIssuerAndUsername(
        rootEm.fork(),
        UserRecord.LOCAL_ISSUER,
        username,
    );
    assert.ok(loadedUser !== null);
    assert.equal(loadedUser.displayName, "Alice Example");
}

// =====================================================================================================================
async function upgradesLegacyAppLoginSessionTableWithoutFailingOnMissingId(): Promise<void> {
    const tempDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-db-upgrade-"));
    const sqlitePath: string = path.join(tempDirectory, "yarddog.sqlite");

    try {
        // seed a SQLite file with the pre-0.1.0 app_login_session primary-key layout (token_hash PK, no id column),
        // an existing session row, a leftover __temp_alter table, and an existing app_user row that must survive
        const seedDb: DatabaseSync = new DatabaseSync(sqlitePath);

        seedDb.exec(`
            CREATE TABLE app_user (
                id TEXT NOT NULL PRIMARY KEY,
                issuer TEXT NOT NULL,
                subject TEXT NOT NULL,
                username TEXT NOT NULL,
                display_name TEXT NOT NULL,
                email TEXT NULL,
                is_disabled INTEGER NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL,
                last_login_at DATETIME NULL,
                provider TEXT NULL,
                groups TEXT NULL
            );
            INSERT INTO app_user (id, issuer, subject, username, display_name, is_disabled, created_at)
            VALUES ('u-1', 'local', 'u-1', 'admin', 'Administrator', 0, '2026-12-15T00:00:00.000Z');

            CREATE TABLE app_login_session (
                token_hash TEXT NOT NULL PRIMARY KEY,
                user_id TEXT NOT NULL,
                provider TEXT NOT NULL,
                groups TEXT NOT NULL,
                csrf_token TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                expires_at DATETIME NOT NULL
            );
            INSERT INTO app_login_session (token_hash, user_id, provider, groups, csrf_token, created_at, expires_at)
            VALUES ('legacy-hash', 'u-1', 'local', '[]', 'csrf-1', '2026-12-18T00:00:00.000Z', '2026-12-19T00:00:00.000Z');

            CREATE TABLE app_login_session__temp_alter (
                id TEXT NOT NULL PRIMARY KEY
            );
        `);
        seedDb.close();

        const database: Database = await Database.open(sqlitePath);

        try {
            const rootEntityManager: EntityManager = database.entityManager();
            const preservedUser: UserRecord | null = await rootEntityManager.transactional(
                (entityManager: EntityManager) => UserRecord.findById(entityManager, "u-1"),
            );

            assert.notEqual(preservedUser, null);
            assert.equal(preservedUser?.username, "admin");

            // creating a new 0.1.0 login session with its generated UUID id succeeds on the upgraded table
            const createdSession: LoginSessionRecord = await rootEntityManager.transactional(
                (entityManager: EntityManager) => LoginSessionRecord.create(
                    entityManager,
                    {
                        token: "fresh-session-secret-token",
                        userId: "u-1",
                        providerId: "local",
                        providerGroupNames: [],
                        csrfToken: "fresh-csrf",
                        createdAt: new Date("2026-12-18T12:00:00.000Z"),
                        expiresAt: new Date("2026-12-18T20:00:00.000Z"),
                    },
                ),
            );

            assert.match(createdSession.id, /^[0-9a-f-]{36}$/);

            // re-opening the already-upgraded database preserves the new 0.1.0 login session
        }
        finally {
            await database.close();
        }

        const reopenedDatabase: Database = await Database.open(sqlitePath);

        try {
            const sessions: LoginSessionRecord[] = await reopenedDatabase.entityManager().transactional(
                (entityManager: EntityManager) => LoginSessionRecord.listNewestFirst(entityManager),
            );

            assert.equal(sessions.length, 1);
            assert.equal(sessions[0]?.userId, "u-1");
        }
        finally {
            await reopenedDatabase.close();
        }
    }
    finally {
        await fs.rm(
            tempDirectory,
            {
                recursive: true,
                force: true,
            },
        );
    }
}

// =====================================================================================================================
async function upgradesLegacyStepRunTableWithoutFailingOnMissingOutputs(): Promise<void> {
    const tempDirectory: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-step-run-upgrade-"));
    const sqlitePath: string = path.join(tempDirectory, "yarddog.sqlite");

    try {
        const seedDb: DatabaseSync = new DatabaseSync(sqlitePath);

        seedDb.exec(`
            CREATE TABLE step_run (
                id TEXT NOT NULL PRIMARY KEY,
                run_id TEXT NOT NULL,
                step_id TEXT NOT NULL,
                step_index INTEGER NOT NULL,
                step_name TEXT NOT NULL,
                target_id TEXT NOT NULL,
                target_name TEXT NOT NULL,
                started_at DATETIME NOT NULL,
                stdout_path TEXT NOT NULL,
                stderr_path TEXT NOT NULL,
                status TEXT NOT NULL,
                ended_at DATETIME NULL,
                error_message TEXT NULL
            );
            INSERT INTO step_run (
                id, run_id, step_id, step_index, step_name, target_id, target_name,
                started_at, stdout_path, stderr_path, status, ended_at, error_message
            )
            VALUES (
                'step-legacy-1', 'run-legacy-1', '0-deploy-host1', 0, 'deploy', 'target-1', 'host1',
                1700000000000, '/data/logs/stdout.log', '/data/logs/stderr.log', 'success', 1700000001000, NULL
            );
        `);
        seedDb.close();

        const database: Database = await Database.open(sqlitePath);

        try {
            const migratedStep: StepRun | null = await StepRun.findById(
                database.entityManager().fork(),
                "step-legacy-1",
            );

            assert.notEqual(migratedStep, null);
            assert.deepEqual(migratedStep?.outputs, {});
            assert.equal(migratedStep?.summaryMarkdown, null);
        }
        finally {
            await database.close();
        }

        const reopenedDatabase: Database = await Database.open(sqlitePath);

        try {
            const reloadedStep: StepRun | null = await StepRun.findById(
                reopenedDatabase.entityManager().fork(),
                "step-legacy-1",
            );

            assert.notEqual(reloadedStep, null);
            assert.deepEqual(reloadedStep?.outputs, {});
        }
        finally {
            await reopenedDatabase.close();
        }
    }
    finally {
        await fs.rm(
            tempDirectory,
            {
                recursive: true,
                force: true,
            },
        );
    }
}
