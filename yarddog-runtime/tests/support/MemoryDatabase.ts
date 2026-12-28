import * as crypto from "node:crypto";
import type { EntityManager, MikroORM } from "@mikro-orm/core";
import { MikroORM as PostgreSqlMikroORM } from "@mikro-orm/postgresql";
import { MikroORM as SqliteMikroORM } from "@mikro-orm/sqlite";
import * as runtimeSchemasModule from "@quantgebra/yarddog-runtime/records/RuntimeSchemas.ts";

const POSTGRES_URL_REGEXP: RegExp = /^postgres(?:ql)?:\/\//i;

// =====================================================================================================================
// a test database holding the runtime's tables: SQLite in memory by default, or an isolated ephemeral PostgreSQL schema
// when TEST_DATABASE_URL names a postgres:// or postgresql:// database
export class MemoryDatabase {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // opens the database with every table of the runtime
    public static async open(): Promise<MemoryDatabase> {
        let result: MemoryDatabase;
        const testDatabaseUrl: string = process.env.TEST_DATABASE_URL?.trim() ?? "";

        if (testDatabaseUrl !== "") {
            if (!POSTGRES_URL_REGEXP.test(testDatabaseUrl)) {
                throw new Error(
                    "Invalid TEST_DATABASE_URL: must be a postgres:// or postgresql:// URL; leave it unset for SQLite.",
                );
            }

            const ephemeralSchema: string = `yd_rt_test_${crypto.randomUUID().replaceAll("-", "")}`;
            const postgres: PostgreSqlMikroORM = await PostgreSqlMikroORM.init({
                clientUrl: testDatabaseUrl,
                schema: ephemeralSchema,
                driverOptions: {
                    options: `-c search_path=${ephemeralSchema}`,
                },
                pool: {
                    min: 0,
                    max: 4,
                },
                entities: runtimeSchemasModule.RUNTIME_SCHEMAS,
            });

            try {
                await postgres.em.getConnection().execute(`CREATE SCHEMA IF NOT EXISTS "${ephemeralSchema}"`);
                await postgres.schema.update({ schema: ephemeralSchema });
            }
            catch (error) {
                await postgres.close();
                throw error;
            }

            result = new MemoryDatabase(postgres, ephemeralSchema);
        }
        else {
            const sqlite: SqliteMikroORM = await SqliteMikroORM.init({
                dbName: ":memory:",
                entities: runtimeSchemasModule.RUNTIME_SCHEMAS,
            });

            await sqlite.schema.update();
            result = new MemoryDatabase(sqlite, null);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    private readonly orm: MikroORM;
    private readonly ephemeralSchema: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    private constructor(orm: MikroORM, ephemeralSchema: string | null) {
        this.orm = orm;
        this.ephemeralSchema = ephemeralSchema;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an entity manager for reading and writing records, as the one of the server's database is
    public entityManager(): EntityManager {
        return this.orm.em;
    }

    // -----------------------------------------------------------------------------------------------------------------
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
