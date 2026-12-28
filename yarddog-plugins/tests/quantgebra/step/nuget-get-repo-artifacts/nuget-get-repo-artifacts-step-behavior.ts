import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import type { ResolvedActionBundle } from "@quantgebra/workdog-config/actions/action-reference.js";
import type { Step, StepOwner } from "@quantgebra/workdog-config/automation/step.js";
import type { Command } from "@quantgebra/workdog-config/core/command.js";
import type { BasicCredentials, CredentialSource } from "@quantgebra/workdog-config/core/credential-source.js";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import {
    NugetGetRepoArtifactsStepPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/step/nuget-get-repo-artifacts/NugetGetRepoArtifactsStepPlugin.ts";
import {
    NugetPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/nuget/NugetPackageRepository.ts";

const OWNER: StepOwner = {
    name: "Fixture process",
    path: path.join("fixtures", "process.json"),
};

// =====================================================================================================================
// the credentials that the server keeps, of which there is one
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
                userName: "alice",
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
    // the version label of the release
    public readonly version: string = "R-1";
    public readonly credentialSource: CredentialSource | null = null;
    public readonly subjectVariables: Readonly<Record<string, string>> = {};
    public readonly priorOutputs: Readonly<Record<string, string>> = {};
    // the packages of the release
    private readonly packages: ReleasePackage[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(packages: ReleasePackage[]) {
        this.packages = packages;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public resolveAction(): ResolvedActionBundle {
        throw new Error("unused in package step test");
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
    const plugin: NugetGetRepoArtifactsStepPlugin = new NugetGetRepoArtifactsStepPlugin();

    stepNamesThePackageItDownloads(plugin);
    stepDownloadsThePackageItNamesIntoItsOwnFolder(plugin);
    stepRefusesAPackageRepositoryThatIsNotNuget(plugin);
    console.log("All nuget get repo artifacts step scenarios passed.");
}

// =====================================================================================================================
function createStep(plugin: NugetGetRepoArtifactsStepPlugin, instance: Record<string, unknown>): Step<ReleaseSubject> {
    return plugin.createStepFromJson(
        {
            name: "Get schema",
            targets: {
                allOf: [],
                anyOf: [],
                noneOf: [],
            },
            plugin: "nuget-get-repo-artifacts",
            instance,
        },
        OWNER,
    );
}

// =====================================================================================================================
function stepNamesThePackageItDownloads(plugin: NugetGetRepoArtifactsStepPlugin): void {
    console.log("1. the step is configured with the logical name of the package it downloads, which it must have");

    assert.deepEqual(createStep(plugin, { package: "database" }).packageAliases(), ["database"]);
    assert.throws(() => createStep(plugin, {}), /package/);
    assert.throws(() => createStep(plugin, { package: "database", other: 1 }), /other/);
    console.log("PASS\n");
}

// =====================================================================================================================
function stepDownloadsThePackageItNamesIntoItsOwnFolder(plugin: NugetGetRepoArtifactsStepPlugin): void {
    console.log("2. the step downloads the package it names, at the version of the release, into a folder of its own");

    const repository: NugetPackageRepository = new NugetPackageRepository(
        "d0000000-0000-4000-8000-000000000001",
        "artifacts",
        "https://packrat.example/nuget/main/v3/index.json",
        "artifacts",
    );

    repository.useCredentials(new OneCredential());

    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "app",
            name: "Fixture.App",
            packageRepository: repository,
            version: "1.0.0",
        },
        {
            alias: "database",
            name: "Fixture.Schema",
            packageRepository: repository,
            version: "1.0.1-schema",
        },
    ]);
    const command: Command = createStep(plugin, { package: "database" }).command(release);

    assert.equal(command.env.PACKAGE_ID, "Fixture.Schema");
    assert.equal(command.env.PACKAGE_VERSION, "1.0.1-schema");
    assert.equal(command.env.PACKAGE_ARTIFACT_URL, repository.packageUrl("Fixture.Schema", "1.0.1-schema"));
    assert.equal(command.env.ARTIFACT_OUTPUT_PATH, path.join("local-artifact", "database"));
    assert.equal(command.env.DOWNLOAD_USERNAME, "alice");
    assert.equal(command.env.DOWNLOAD_PASSWORD, "secret");

    const otherCommand: Command = createStep(plugin, { package: "app" }).command(release);

    assert.equal(otherCommand.env.PACKAGE_ID, "Fixture.App");
    assert.equal(otherCommand.env.ARTIFACT_OUTPUT_PATH, path.join("local-artifact", "app"));
    assert.throws(() => createStep(plugin, { package: "nope" }).command(release), /no package nope/);
    console.log("PASS\n");
}

// =====================================================================================================================
class OtherPackageRepository extends PackageRepository { }

// =====================================================================================================================
function stepRefusesAPackageRepositoryThatIsNotNuget(plugin: NugetGetRepoArtifactsStepPlugin): void {
    console.log("3. the step refuses a package that is in a package repository that is not a NuGet one");

    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "app",
            name: "Fixture.App",
            packageRepository: new OtherPackageRepository("id", "elsewhere"),
            version: "1.0.0",
        },
    ]);

    assert.throws(
        () => createStep(plugin, { package: "app" }).command(release),
        /Package repository elsewhere is not a NuGet package repository\./,
    );
    console.log("PASS\n");
}

test("all scenarios", async () => {
    runScenarios();
});
