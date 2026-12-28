import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ResolvedActionBundle } from "@quantgebra/workdog-config/actions/action-reference.js";
import type { Step, StepOwner } from "@quantgebra/workdog-config/automation/step.js";
import type { Command } from "@quantgebra/workdog-config/core/command.js";
import type { CredentialSource } from "@quantgebra/workdog-config/core/credential-source.js";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import {
    DirectoryGetPackageStepPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/step/directory-get-package/DirectoryGetPackageStepPlugin.ts";
import {
    DirectoryPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/directory/DirectoryPackageRepository.ts";

const OWNER: StepOwner = {
    name: "Fixture process",
    path: path.join("fixtures", "process.json"),
};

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
class OtherPackageRepository extends PackageRepository { }

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const plugin: DirectoryGetPackageStepPlugin = new DirectoryGetPackageStepPlugin();

    stepNamesThePackageItFetches(plugin);
    await stepUploadsTheVersionFolderIntoAFolderOfItsOwn(plugin);
    stepRefusesAPackageRepositoryThatIsNotADirectory(plugin);
    console.log("All directory get package step scenarios passed.");
}

// =====================================================================================================================
function createStep(plugin: DirectoryGetPackageStepPlugin, instance: Record<string, unknown>): Step<ReleaseSubject> {
    return plugin.createStepFromJson(
        {
            name: "Get server",
            targets: {
                allOf: [],
                anyOf: [],
                noneOf: [],
            },
            plugin: "directory-get-package",
            instance,
        },
        OWNER,
    );
}

// =====================================================================================================================
function stepNamesThePackageItFetches(plugin: DirectoryGetPackageStepPlugin): void {
    console.log("1. the step is configured with the logical name of the package it fetches, which it must have");

    assert.deepEqual(createStep(plugin, { package: "server" }).packageAliases(), ["server"]);
    assert.throws(() => createStep(plugin, {}), /package/);
    assert.throws(
        () => createStep(
            plugin,
            {
                package: "server",
                other: 1,
            },
        ),
        /other/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function stepUploadsTheVersionFolderIntoAFolderOfItsOwn(plugin: DirectoryGetPackageStepPlugin): Promise<void> {
    console.log("2. the step has the release's version folder put into a folder of its own, or names it missing");

    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "directory-step-test-"));

    try {
        const repository: DirectoryPackageRepository = new DirectoryPackageRepository("id", "local-packages", root);
        const release: PackagesRelease = new PackagesRelease([
            {
                alias: "server",
                name: "packrat-server",
                packageRepository: repository,
                version: "0.1.0-202611261530",
            },
            {
                alias: "missing",
                name: "packrat-server",
                packageRepository: repository,
                version: "9.9.9",
            },
        ]);

        await fs.mkdir(path.join(root, "packrat-server", "0.1.0-202611261530"), { recursive: true });

        const command: Command = createStep(plugin, { package: "server" }).command(release);

        assert.equal(command.executable, "bash");
        assert.ok(command.args[0]?.endsWith(path.join("directory-get-package", "steps", "report-package", "step.sh")));
        await fs.access(command.args[0] ?? "");
        assert.deepEqual(command.uploads, [
            {
                source: path.join(root, "packrat-server", "0.1.0-202611261530"),
                destination: "local-artifact/server",
            },
        ]);
        assert.deepEqual(command.env, {
            ARTIFACT_REPOSITORY_ID: "local-packages",
            PACKAGE_ID: "packrat-server",
            PACKAGE_VERSION: "0.1.0-202611261530",
            ARTIFACT_OUTPUT_PATH: "local-artifact/server",
        });

        assert.throws(
            () => createStep(plugin, { package: "missing" }).command(release),
            /local-packages has no version 9\.9\.9 of packrat-server/,
        );
        assert.throws(() => createStep(plugin, { package: "nope" }).command(release), /no package nope/);
    }
    finally {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
    console.log("PASS\n");
}

// =====================================================================================================================
function stepRefusesAPackageRepositoryThatIsNotADirectory(plugin: DirectoryGetPackageStepPlugin): void {
    console.log("3. the step refuses a package that is in a package repository that is not a directory one");

    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "server",
            name: "packrat-server",
            packageRepository: new OtherPackageRepository("id", "elsewhere"),
            version: "1.0.0",
        },
    ]);

    assert.throws(
        () => createStep(plugin, { package: "server" }).command(release),
        /Package repository elsewhere is not a directory package repository\./,
    );
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split
// into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
