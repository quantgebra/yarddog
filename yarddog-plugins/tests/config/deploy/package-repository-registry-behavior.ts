import { beforeAll, test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import { filesOf } from "@quantgebra/yarddog-config/tests/support/FixtureFiles.ts";
import { ShippedPlugins } from "../../support/ShippedPlugins.ts";
import * as fixtureIdsModule from "@quantgebra/yarddog-config/tests/support/FixtureIds.ts";
import * as pathsModule from "@quantgebra/yarddog-config/tests/support/Paths.ts";

let plugins: ShippedPlugins;

beforeAll(async () => {
    plugins = await ShippedPlugins.load(pathsModule.PLUGINS_DIRECTORY);
});

test("package repositories are found by name and id", () => packageRepositoriesAreFoundByNameAndById(plugins));
test(
    "an unknown name or id lists the package repositories",
    () => unknownNameOrIdIsRefusedListingThePackageRepositories(plugins),
);
test(
    "package repository files with problems are refused",
    () => packageRepositoryFilesWithProblemsAreRefused(plugins),
);

// =====================================================================================================================
async function readFrom(plugins: ShippedPlugins, folder: string): Promise<PackageRepositoryRegistry> {
    return PackageRepositoryRegistry.read(
        plugins.packageRepositoryPlugins,
        await filesOf(path.join(pathsModule.FIXTURES_DIRECTORY, folder), "package-repository"),
    );
}

// =====================================================================================================================
async function packageRepositoriesAreFoundByNameAndById(plugins: ShippedPlugins): Promise<void> {
    const registry: PackageRepositoryRegistry = await readFrom(plugins, "config");
    const byName: PackageRepository = registry.getByName("artifacts");

    assert.deepEqual(registry.all().map((item) => item.name), ["artifacts"]);
    assert.equal(registry.hasByName("artifacts"), true);
    assert.equal(registry.hasByName("nope"), false);
    assert.equal(registry.hasById(fixtureIdsModule.PACKAGE_REPOSITORY_ID), true);
    assert.equal(registry.hasById(fixtureIdsModule.UNKNOWN_PACKAGE_REPOSITORY_ID), false);
    assert.equal(byName.id, fixtureIdsModule.PACKAGE_REPOSITORY_ID);
    assert.equal(registry.getById(fixtureIdsModule.PACKAGE_REPOSITORY_ID), byName);
}

// =====================================================================================================================
async function unknownNameOrIdIsRefusedListingThePackageRepositories(plugins: ShippedPlugins): Promise<void> {
    const registry: PackageRepositoryRegistry = await readFrom(plugins, "config");

    assert.throws(
        () => registry.getByName("nope"),
        /Unknown package repository "nope"\. Known package repositories: artifacts\./,
    );
    assert.throws(
        () => registry.getById(fixtureIdsModule.UNKNOWN_PACKAGE_REPOSITORY_ID),
        new RegExp(
            `Unknown package repository id "${fixtureIdsModule.UNKNOWN_PACKAGE_REPOSITORY_ID}"\\. `
            + `Known package repositories: artifacts \\(${fixtureIdsModule.PACKAGE_REPOSITORY_ID}\\)\\.`,
        ),
    );
}

// =====================================================================================================================
async function packageRepositoryFilesWithProblemsAreRefused(plugins: ShippedPlugins): Promise<void> {
    await assert.rejects(
        readFrom(plugins, "package-repositories-duplicate"),
        /Package repository name "same" is used by both .*a\.package-repository\.json and .*b\.package-rep/,
    );
    await assert.rejects(
        readFrom(plugins, "package-repositories-duplicate-id"),
        /Package repository id d0000000-0000-4000-8000-000000000021 is used by both .*a\.package-repository/,
    );
    await assert.rejects(
        readFrom(plugins, "package-repositories-unknown-plugin"),
        new RegExp(
            "pigeon\\.package-repository\\.json: Unknown package-repository plugin "
            + "\"quantgebra\\.package-repository\\.pigeon\\.CarrierPigeonRepositoryPlugin\"\\.",
        ),
    );
    await assert.rejects(
        readFrom(plugins, "package-repositories-bad-instance"),
        /packrat\.package-repository\.json: Package repository "packrat-no-url" \(plugin .*Nuget.*\): url: /,
    );
    await assert.rejects(readFrom(plugins, "does-not-exist"), /Directory not found: .*does-not-exist/);
}
