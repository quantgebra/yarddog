import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { DeployServerConfig } from "@quantgebra/yarddog-server/DeployServerConfig.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

const repositoryRoot: string = pathsModule.REPOSITORY_ROOT;

test(
    "folders belong to this repository and the database defaults to the working folder",
    foldersAreThoseOfThisRepositoryAndDatabaseDefaultsToTheWorkingFolder,
);
test("the database can be set from the environment", databaseCanBeSetFromTheEnvironment);
test("an empty database setting means the default", emptyDatabaseSettingMeansDefault);
test("one data folder holds the database, snapshots and logs", oneDataFolderHoldsTheDatabaseTheSnapshotsAndTheLogs);
test("a server configured from the environment has authentication", aServerFromTheEnvironmentHasAuthentication);
test(
    "the HTTP server listens on loopback unless told otherwise",
    theHttpServerListensOnTheLoopbackAddressUnlessToldOtherwise,
);
test("invalid HTTP settings are refused by variable name", invalidHttpSettingsAreRefusedByName);
test("the plugins directory can be overridden from the environment", pluginsDirectoryCanBeOverriddenFromEnvironment);
test("PostgreSQL URLs are read from DATABASE_URL or YARDDOG_DATABASE_URL and invalid schemes are refused", postgresDatabaseUrlsAreValidated);
test("YARDDOG_TRUST_PROXY defaults to false and parses booleans, hop counts, and subnets", trustProxyIsParsedFromEnvironment);

// =====================================================================================================================
function foldersAreThoseOfThisRepositoryAndDatabaseDefaultsToTheWorkingFolder(): void {
    const config: DeployServerConfig = DeployServerConfig.fromEnvironment({});

    assert.equal(config.pluginsDirectory, path.join(repositoryRoot, "yarddog-plugins", "src"));
    assert.deepEqual(config.configRepositories.all(), []);
    assert.equal(config.databasePath, path.resolve("yarddog-data", "yarddog.sqlite"));
}

// =====================================================================================================================
function databaseCanBeSetFromTheEnvironment(): void {
    const environment: NodeJS.ProcessEnv = { YARDDOG_DATABASE: "/var/lib/yarddog.sqlite" };
    const config: DeployServerConfig = DeployServerConfig.fromEnvironment(environment);

    assert.equal(config.databasePath, "/var/lib/yarddog.sqlite");
}

// =====================================================================================================================
function oneDataFolderHoldsTheDatabaseTheSnapshotsAndTheLogs(): void {
    const inData: DeployServerConfig = DeployServerConfig.fromEnvironment({ YARDDOG_DATA: "/data" });

    assert.equal(inData.databasePath, path.join("/data", "yarddog.sqlite"));
    assert.equal(inData.snapshotDirectory, path.join("/data", "config-snapshots"));
    assert.equal(inData.logDirectory, path.join("/data", "logs"));

    // an empty setting, as left in a copied .env file, is the default folder, and a relative one is from the working
    // folder
    const emptyDeployServerConfig: DeployServerConfig = DeployServerConfig.fromEnvironment({ YARDDOG_DATA: "" });
    const relativeDeployServerConfig: DeployServerConfig = DeployServerConfig.fromEnvironment(
        { YARDDOG_DATA: "state" },
    );

    assert.equal(emptyDeployServerConfig.logDirectory, path.resolve("yarddog-data", "logs"));
    assert.equal(relativeDeployServerConfig.databasePath, path.resolve("state", "yarddog.sqlite"));

    // the database and the snapshots can still be somewhere else
    const apart: DeployServerConfig = DeployServerConfig.fromEnvironment({
        YARDDOG_DATA: "/data",
        YARDDOG_DATABASE: "/db/yarddog.sqlite",
        YARDDOG_SNAPSHOTS: "/fast/snapshots",
    });

    assert.equal(apart.databasePath, "/db/yarddog.sqlite");
    assert.equal(apart.snapshotDirectory, "/fast/snapshots");
    assert.equal(apart.logDirectory, path.join("/data", "logs"));
    assert.equal(DeployServerConfig.databasePathFrom({ YARDDOG_DATA: "/data" }), path.join("/data", "yarddog.sqlite"));
}

// =====================================================================================================================
function aServerFromTheEnvironmentHasAuthentication(): void {
    assert.equal(DeployServerConfig.fromEnvironment({}).isAuthEnabled, true);
    assert.equal(new DeployServerConfig(repositoryRoot, new ConfigRepositories([]), ":memory:").isAuthEnabled, false);
}

// =====================================================================================================================
function emptyDatabaseSettingMeansDefault(): void {
    const config: DeployServerConfig = DeployServerConfig.fromEnvironment({ YARDDOG_DATABASE: "" });

    assert.equal(config.databasePath, path.resolve("yarddog-data", "yarddog.sqlite"));
}

// =====================================================================================================================
function theHttpServerListensOnTheLoopbackAddressUnlessToldOtherwise(): void {
    const defaults: DeployServerConfig = DeployServerConfig.fromEnvironment({});
    const set: DeployServerConfig = DeployServerConfig.fromEnvironment({
        YARDDOG_HOST: "0.0.0.0",
        YARDDOG_PORT: "9000",
    });

    assert.equal(defaults.httpHost, "127.0.0.1");
    assert.equal(defaults.httpPort, 8420);
    assert.equal(set.httpHost, "0.0.0.0");
    assert.equal(set.httpPort, 9000);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_PORT: "0" }).httpPort, 0);
}

// =====================================================================================================================
function invalidHttpSettingsAreRefusedByName(): void {
    assert.throws(
        () => DeployServerConfig.fromEnvironment({ YARDDOG_PORT: "abc" }),
        /Invalid http server settings: YARDDOG_PORT: /,
    );
    assert.throws(() => DeployServerConfig.fromEnvironment({ YARDDOG_PORT: "70000" }), /YARDDOG_PORT: /);
    assert.throws(() => DeployServerConfig.fromEnvironment({ YARDDOG_HOST: "  " }), /YARDDOG_HOST: /);
}

// =====================================================================================================================
function pluginsDirectoryCanBeOverriddenFromEnvironment(): void {
    const config: DeployServerConfig = DeployServerConfig.fromEnvironment({
        YARDDOG_PLUGINS_DIRECTORY: "custom-plugins",
    });

    assert.equal(config.pluginsDirectory, path.resolve("custom-plugins"));
}

// =====================================================================================================================
function postgresDatabaseUrlsAreValidated(): void {
    const fromDatabaseUrl: DeployServerConfig = DeployServerConfig.fromEnvironment({
        DATABASE_URL: "postgres://yarddog:secret@db.example.com:5432/yarddog",
    });
    assert.equal(fromDatabaseUrl.databasePath, "postgres://yarddog:secret@db.example.com:5432/yarddog");

    const fromYarddogUrl: DeployServerConfig = DeployServerConfig.fromEnvironment({
        DATABASE_URL: "postgres://ignored@db.example.com:5432/other",
        YARDDOG_DATABASE_URL: "postgresql://yarddog:secret@db.example.com:5432/yarddog_prod",
    });
    assert.equal(fromYarddogUrl.databasePath, "postgresql://yarddog:secret@db.example.com:5432/yarddog_prod");

    const fromYarddogDatabase: DeployServerConfig = DeployServerConfig.fromEnvironment({
        YARDDOG_DATABASE: "postgresql://yarddog:secret@127.0.0.1:5432/yarddog",
    });
    assert.equal(fromYarddogDatabase.databasePath, "postgresql://yarddog:secret@127.0.0.1:5432/yarddog");

    assert.throws(
        () => DeployServerConfig.fromEnvironment({ DATABASE_URL: "mysql://localhost:3306/yarddog" }),
        /Invalid database settings: DATABASE_URL: must be a postgres:\/\/ or postgresql:\/\/ URL/,
    );
    assert.throws(
        () => DeployServerConfig.fromEnvironment({ YARDDOG_DATABASE_URL: "/var/lib/yarddog.sqlite" }),
        /Invalid database settings: YARDDOG_DATABASE_URL: must be a postgres:\/\/ or postgresql:\/\/ URL/,
    );
    assert.throws(
        () => DeployServerConfig.fromEnvironment({ YARDDOG_DATABASE: "mysql://localhost:3306/yarddog" }),
        /Invalid database settings: YARDDOG_DATABASE: must be a postgres:\/\/ or postgresql:\/\/ URL/,
    );
}

// =====================================================================================================================
function trustProxyIsParsedFromEnvironment(): void {
    assert.equal(DeployServerConfig.fromEnvironment({}).trustProxy, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "   " }).trustProxy, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "false" }).trustProxy, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "FALSE" }).trustProxy, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "0" }).trustProxy, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "true" }).trustProxy, true);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "TRUE" }).trustProxy, true);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "1" }).trustProxy, 1);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "2" }).trustProxy, 2);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "loopback" }).trustProxy, "loopback");
    assert.equal(
        DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "loopback, 172.16.0.0/12" }).trustProxy,
        "loopback, 172.16.0.0/12",
    );
    assert.throws(
        () => DeployServerConfig.fromEnvironment({ YARDDOG_TRUST_PROXY: "1\nbad" }),
        /Invalid http server settings: YARDDOG_TRUST_PROXY:/,
    );
    assert.equal(DeployServerConfig.fromEnvironment({}).isInsecureHttpAllowed, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_ALLOW_INSECURE_HTTP: "false" }).isInsecureHttpAllowed, false);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_ALLOW_INSECURE_HTTP: "true" }).isInsecureHttpAllowed, true);
    assert.equal(DeployServerConfig.fromEnvironment({ YARDDOG_ALLOW_INSECURE_HTTP: "1" }).isInsecureHttpAllowed, true);
    assert.throws(
        () => DeployServerConfig.fromEnvironment({ YARDDOG_ALLOW_INSECURE_HTTP: "maybe" }),
        /Invalid http server settings: YARDDOG_ALLOW_INSECURE_HTTP:/,
    );
}
