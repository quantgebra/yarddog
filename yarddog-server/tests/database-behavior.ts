import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { UserRecord } from "@quantgebra/barnowl-auth/UserRecord.js";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import { Database } from "@quantgebra/yarddog-server/Database.ts";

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
