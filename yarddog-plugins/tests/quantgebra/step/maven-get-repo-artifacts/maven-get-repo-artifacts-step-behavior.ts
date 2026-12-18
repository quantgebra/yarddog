import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import type { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import type { BasicCredentials, CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { Step, StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import {
    MavenGetRepoArtifactsStepPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/step/maven-get-repo-artifacts/MavenGetRepoArtifactsStepPlugin.ts";
import {
    MavenPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/maven/MavenPackageRepository.ts";

const OWNER: StepOwner = {
    name: "Fixture process",
    path: path.join("fixtures", "process.json"),
};

// =====================================================================================================================
// the one credential held by the test server
class OneCredential implements CredentialSource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    public basic(name: string): BasicCredentials | null {
        let result: BasicCredentials | null = null;

        if (name === "artifacts") {
            result = {
                userName: "packrat",
                password: "secret",
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public value(): string | null {
        return null;
    }
}

// =====================================================================================================================
// a release that has the given packages, found by their logical names
class PackagesRelease implements ReleaseSubject {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    public readonly version: string = "R-1";
    private readonly packages: ReleasePackage[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(packages: ReleasePackage[]) {
        this.packages = packages;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public packageFor(alias: string): ReleasePackage {
        const result: ReleasePackage | undefined = this.packages.find((item) => item.alias === alias);

        if (result === undefined) {
            throw new Error(`no package ${alias}`);
        }

        return result;
    }
}

// =====================================================================================================================
function runScenarios(): void {
    const plugin: MavenGetRepoArtifactsStepPlugin = new MavenGetRepoArtifactsStepPlugin();

    stepNamesThePackageItDownloads(plugin);
    stepDownloadsAndVerifiesThePackageItNames(plugin);
    stepRefusesAPackageRepositoryThatIsNotMaven(plugin);
    console.log("All Maven get repository artifacts scenarios passed.");
}

// =====================================================================================================================
function createStep(plugin: MavenGetRepoArtifactsStepPlugin, instance: Record<string, unknown>): Step<ReleaseSubject> {
    return plugin.createStepFromJson(
        {
            name: "Get application",
            targets: {
                allOf: [],
                anyOf: [],
                noneOf: [],
            },
            plugin: "maven-get-repo-artifacts",
            instance,
        },
        OWNER,
    );
}

// =====================================================================================================================
function stepNamesThePackageItDownloads(plugin: MavenGetRepoArtifactsStepPlugin): void {
    assert.deepEqual(createStep(plugin, { package: "application" }).packageAliases(), ["application"]);
    assert.throws(() => createStep(plugin, {}), /package/);
    assert.throws(() => createStep(plugin, {
        package: "application",
        other: 1,
    }), /other/);
}

// =====================================================================================================================
function stepDownloadsAndVerifiesThePackageItNames(plugin: MavenGetRepoArtifactsStepPlugin): void {
    const repository: MavenPackageRepository = new MavenPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        "artifacts",
        "https://packrat.example/maven/releases",
        "artifacts",
    );
    repository.useCredentials(new OneCredential());

    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: repository,
            version: "5.0-build-57",
        },
    ]);
    const command: Command = createStep(plugin, { package: "application" }).command(release);

    assert.equal(command.env.PACKAGE_ID, "com.example:orders-service");
    assert.equal(command.env.PACKAGE_VERSION, "5.0-build-57");
    assert.equal(command.env.PACKAGE_ARTIFACT_URL, repository.packageUrl(
        "com.example:orders-service",
        "5.0-build-57",
    ));
    assert.equal(command.env.PACKAGE_CHECKSUM_URL, repository.checksumUrl(
        "com.example:orders-service",
        "5.0-build-57",
    ));
    assert.equal(command.env.ARTIFACT_OUTPUT_PATH, path.join("local-artifact", "application"));
    assert.equal(command.env.DOWNLOAD_USERNAME, "packrat");
    assert.equal(command.env.DOWNLOAD_PASSWORD, "secret");
    assert.deepEqual(command.secrets, ["DOWNLOAD_PASSWORD"]);
    assert.throws(() => createStep(plugin, { package: "nope" }).command(release), /no package nope/);
}

// =====================================================================================================================
class OtherPackageRepository extends PackageRepository { }

// =====================================================================================================================
function stepRefusesAPackageRepositoryThatIsNotMaven(plugin: MavenGetRepoArtifactsStepPlugin): void {
    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "application",
            name: "com.example:orders-service",
            packageRepository: new OtherPackageRepository("id", "elsewhere"),
            version: "5.0-build-57",
        },
    ]);

    assert.throws(
        () => createStep(plugin, { package: "application" }).command(release),
        /Package repository elsewhere is not a Maven package repository\./,
    );
}

// =====================================================================================================================
test("all Maven get repository artifacts scenarios", () => {
    runScenarios();
});
