import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { EntityManager, EntitySchema, MikroORM } from "@mikro-orm/core";
import { MikroORM as PostgreSqlMikroORM } from "@mikro-orm/postgresql";
import { MikroORM as SqliteMikroORM } from "@mikro-orm/sqlite";
import * as authSchemasModule from "@quantgebra/barnowl-auth/AuthSchemas.js";
import { AuthMigrations } from "@quantgebra/barnowl-auth/migrations/AuthMigrations.js";
import * as rbacSchemasModule from "@quantgebra/barnowl-rbac/RbacSchemas.js";
import * as runtimeSchemasModule from "@quantgebra/yarddog-runtime/RuntimeSchemas.ts";
import { GrantRuleRecordSchema } from "@quantgebra/yarddog-server/permissions/GrantRuleRecord.ts";
import { PermissionRecordSchema } from "@quantgebra/yarddog-server/permissions/PermissionRecord.ts";

// the database name that keeps everything in memory on SQLite (or in an ephemeral schema when TEST_DATABASE_URL is set)
const IN_MEMORY: string = ":memory:";
const POSTGRES_URL_REGEXP: RegExp = /^postgres(?:ql)?:\/\//i;
const ANY_URL_SCHEME_REGEXP: RegExp = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const SAFE_SCHEMA_NAME_REGEXP: RegExp = /^[a-z_][a-z0-9_]*$/;

// =====================================================================================================================
// the database engine backing a Database instance
export type DatabaseDialect = "sqlite" | "postgresql";

// =====================================================================================================================
// the database that holds every record: SQLite by default (a file under the data directory, or ":memory:" in tests), or
// PostgreSQL when given a postgres:// or postgresql:// connection URL. It registers the schemas of the runtime, BarnOwl
// auth and RBAC, and the server's own permission rules, creating or adding missing tables and columns on startup
// without dropping existing tables or columns.
export class Database {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    private static readonly SCHEMAS: EntitySchema[] = [
        ...runtimeSchemasModule.RUNTIME_SCHEMAS,
        ...authSchemasModule.AUTH_SCHEMAS,
        ...rbacSchemasModule.RBAC_SCHEMAS,
        GrantRuleRecordSchema,
        PermissionRecordSchema,
    ];

    // -----------------------------------------------------------------------------------------------------------------
    // whether a database location string is a PostgreSQL connection URL (postgres://... or postgresql://...)
    public static isPostgresUrl(location: string): boolean {
        return POSTGRES_URL_REGEXP.test(location);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // opens a PostgreSQL database (when location is a postgres:// or postgresql:// URL, or when location is ":memory:"
    // and TEST_DATABASE_URL is set) or a SQLite database file, creating or updating any missing tables
    public static async open(location: string): Promise<Database> {
        let result: Database;
        const testDatabaseUrl: string = process.env.TEST_DATABASE_URL?.trim() ?? "";
        const shouldUseEphemeralPostgres: boolean = location === IN_MEMORY && testDatabaseUrl !== "";

        if (Database.isPostgresUrl(location)) {
            result = await Database.openPostgres(location, null);
        }
        else if (shouldUseEphemeralPostgres) {
            if (!Database.isPostgresUrl(testDatabaseUrl)) {
                throw new Error(
                    "Invalid TEST_DATABASE_URL: must be a postgres:// or postgresql:// URL; leave it unset for SQLite.",
                );
            }

            const ephemeralSchema: string = `yd_test_${crypto.randomUUID().replaceAll("-", "")}`;
            result = await Database.openPostgres(testDatabaseUrl, ephemeralSchema);
        }
        else if (ANY_URL_SCHEME_REGEXP.test(location)) {
            throw new Error(
                `Invalid database settings: unsupported database URL "${location}"; `
                + "expected a postgres:// or postgresql:// URL, or a SQLite file path.",
            );
        }
        else {
            result = await Database.openSqlite(location);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // connects to PostgreSQL, honoring optional ?schema= / ?options= URL parameters or an ephemeral test schema
    private static async openPostgres(clientUrl: string, ephemeralSchema: string | null): Promise<Database> {
        const parsedUrl: URL = new URL(clientUrl);
        const urlSchema: string | null = parsedUrl.searchParams.get("schema")?.trim() || null;
        const targetSchema: string | null = ephemeralSchema ?? urlSchema;
        let startupOptions: string | undefined = parsedUrl.searchParams.get("options")?.trim() || undefined;

        if (targetSchema !== null) {
            if (!SAFE_SCHEMA_NAME_REGEXP.test(targetSchema)) {
                throw new Error(`Unsafe PostgreSQL schema identifier: "${targetSchema}".`);
            }

            startupOptions = `-c search_path=${targetSchema}`;
        }

        const orm: PostgreSqlMikroORM = await PostgreSqlMikroORM.init({
            clientUrl,
            ...(targetSchema !== null ? { schema: targetSchema } : {}),
            ...(startupOptions !== undefined ? { driverOptions: { options: startupOptions } } : {}),
            ...(ephemeralSchema !== null ? { pool: { min: 0, max: 4 } } : {}),
            entities: Database.SCHEMAS,
        });

        try {
            if (targetSchema !== null) {
                await orm.em.getConnection().execute(`CREATE SCHEMA IF NOT EXISTS "${targetSchema}"`);
                await AuthMigrations.run(orm.em.getConnection(), "postgresql", targetSchema);
                await orm.schema.update({
                    schema: targetSchema,
                    safe: true,
                });
            }
            else {
                await AuthMigrations.run(orm.em.getConnection(), "postgresql");
                await orm.schema.update({ safe: true });
            }
        }
        catch (error) {
            await orm.close();
            throw error;
        }

        const result: Database = new Database(orm, "postgresql", ephemeralSchema);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // opens a SQLite database (in memory or on disk with WAL enabled and 0600 owner-only file permissions)
    private static async openSqlite(filePath: string): Promise<Database> {
        const isFileBacked: boolean = filePath !== IN_MEMORY;

        if (isFileBacked) {
            await fs.mkdir(path.dirname(filePath), { recursive: true });
        }

        const orm: SqliteMikroORM = await SqliteMikroORM.init({
            dbName: filePath,
            entities: Database.SCHEMAS,
        });

        try {
            if (isFileBacked) {
                await orm.em.getConnection().execute("PRAGMA journal_mode = WAL");
            }

            await AuthMigrations.run(orm.em.getConnection(), "sqlite");
            await orm.schema.update({ safe: true });

            if (isFileBacked) {
                await Database.restrictSqliteFilePermissions(filePath);
            }
        }
        catch (error) {
            await orm.close();
            throw error;
        }

        const result: Database = new Database(orm, "sqlite", null);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // restricts the SQLite database file and any WAL/SHM sidecar files to owner-only read/write (0600)
    private static async restrictSqliteFilePermissions(filePath: string): Promise<void> {
        await fs.chmod(filePath, 0o600);

        for (const suffix of ["-wal", "-shm"]) {
            try {
                await fs.chmod(`${filePath}${suffix}`, 0o600);
            }
            catch {
                // sidecar file may not exist yet
            }
        }
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    private readonly orm: MikroORM;
    private readonly dialectName: DatabaseDialect;
    private readonly ephemeralSchema: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    private constructor(orm: MikroORM, dialectName: DatabaseDialect, ephemeralSchema: string | null) {
        this.orm = orm;
        this.dialectName = dialectName;
        this.ephemeralSchema = ephemeralSchema;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether this database is backed by SQLite
    public isSqlite(): boolean {
        return this.dialectName === "sqlite";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether this database is backed by PostgreSQL
    public isPostgres(): boolean {
        return this.dialectName === "postgresql";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the database's root entity manager; each HTTP request forks it once, and background work opens transactions on it
    public entityManager(): EntityManager {
        return this.orm.em;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // drops any ephemeral test schema and closes the underlying ORM connection pool
    public async close(): Promise<void> {
        try {
            if (this.ephemeralSchema !== null) {
                await this.orm.em.getConnection().execute(`DROP SCHEMA IF EXISTS "${this.ephemeralSchema}" CASCADE`);
            }
        }
        finally {
            await this.orm.close();
        }
    }
}
