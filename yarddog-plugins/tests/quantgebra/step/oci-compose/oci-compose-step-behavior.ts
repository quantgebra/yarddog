import { test } from "vitest";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ResolvedActionBundle } from "@quantgebra/workdog-config/actions/action-reference.js";
import type { Step, StepOwner } from "@quantgebra/workdog-config/automation/step.js";
import type { Command } from "@quantgebra/workdog-config/core/command.js";
import type { BasicCredentials, CredentialSource } from "@quantgebra/workdog-config/core/credential-source.js";
import { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import {
    OciPackageRepository,
} from "@quantgebra/yarddog-plugins/quantgebra/package-repository/oci/OciPackageRepository.ts";
import {
    OciComposeStepPlugin,
} from "@quantgebra/yarddog-plugins/quantgebra/step/oci-compose/OciComposeStepPlugin.ts";

// =====================================================================================================================
// an OCI repository with fixed registry and credentials, so the step's use of the repository contract is observable
class FixtureOciPackageRepository extends OciPackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // registry host used in image references and returned to the step
    private readonly registryHostValue: string;
    // credentials returned to the step, or null for anonymous access
    private readonly basicCredentials: BasicCredentials | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(registryHostValue: string, basicCredentials: BasicCredentials | null = null) {
        super("d0000000-0000-4000-8000-000000000001", "oci", `https://${registryHostValue}`, ".*");
        this.registryHostValue = registryHostValue;
        this.basicCredentials = basicCredentials;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override imageReference(
        packageName: string,
        packageVersion: string,
        packageDigest: string | null = null,
    ): string {
        const suffix: string = packageDigest !== null && packageDigest !== "" ? `@${packageDigest}` : "";

        return `${this.registryHostValue}/${packageName}:${packageVersion}${suffix}`;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override registryHost(): string {
        return this.registryHostValue;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public override credentials(): BasicCredentials | null {
        return this.basicCredentials;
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
    // version label of the release
    public readonly version: string = "R-1";
    public readonly credentialSource: CredentialSource | null = null;
    public readonly subjectVariables: Readonly<Record<string, string>> = {};
    public readonly priorOutputs: Readonly<Record<string, string>> = {};
    // packages of the release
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
class OtherPackageRepository extends PackageRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
}

// =====================================================================================================================
async function runScenarios(): Promise<void> {
    const root: string = await fs.mkdtemp(path.join(os.tmpdir(), "oci-compose-step-test-"));

    try {
        const composePath: string = path.join(root, "compose.yaml");
        const owner: StepOwner = {
            name: "Fixture process",
            path: path.join(root, "process.json"),
        };
        const plugin: OciComposeStepPlugin = new OciComposeStepPlugin();

        await fs.writeFile(composePath, "services:\n  app:\n    image: placeholder\n");
        stepValidatesConfigurationAndTracksFiles(plugin, owner, composePath);
        await stepConfinesComposePathToTheConfigRepositoryRoot(plugin, root);
        await stepDeploysTheSelectedReleasePackage(plugin, owner, composePath);
        stepSupportsAnonymousRepositories(plugin, owner);
        stepRefusesWrongRepositoriesAndUnknownAliases(plugin, owner);
        console.log("All OCI Compose step scenarios passed.");
    }
    finally {
        await fs.rm(root, {
            recursive: true,
            force: true,
        });
    }
}

// =====================================================================================================================
function createStep(
    plugin: OciComposeStepPlugin,
    owner: StepOwner,
    instance: Record<string, unknown>,
): Step<ReleaseSubject> {
    return plugin.createStepFromJson(
        {
            name: "Deploy application",
            targets: {
                allOf: [],
                anyOf: [],
                noneOf: [],
            },
            plugin: "oci-compose",
            instance,
        },
        owner,
    );
}

// =====================================================================================================================
function stepValidatesConfigurationAndTracksFiles(
    plugin: OciComposeStepPlugin,
    owner: StepOwner,
    composePath: string,
): void {
    console.log("1. the step validates its configuration and tracks its package alias and Compose file");

    const step: Step<ReleaseSubject> = createStep(
        plugin,
        owner,
        {
            package: "app",
            composePath: "compose.yaml",
            projectName: "storefront_prod",
        },
    );

    assert.deepEqual(step.packageAliases(), ["app"]);
    assert.deepEqual(step.files(), [composePath]);
    assert.equal(path.isAbsolute(step.files()[0] ?? ""), true);
    assert.throws(() => createStep(plugin, owner, { package: "app" }), /composePath/);
    assert.throws(
        () => createStep(
            plugin,
            owner,
            {
                package: "app",
                composePath: "compose.yaml",
                projectName: "Storefront",
            },
        ),
        /projectName/,
    );
    assert.throws(
        () => createStep(
            plugin,
            owner,
            {
                package: "app",
                composePath: "missing.yaml",
                projectName: "storefront",
            },
        ),
        /Compose file not found/,
    );
    assert.throws(
        () => createStep(
            plugin,
            owner,
            {
                package: "app",
                composePath: "compose.yaml",
                projectName: "storefront",
                other: true,
            },
        ),
        /other/,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function stepConfinesComposePathToTheConfigRepositoryRoot(
    plugin: OciComposeStepPlugin,
    tempRoot: string,
): Promise<void> {
    console.log("1b. composePath stays relative inside rootDirectory and refuses absolute, .. and symlink escapes");

    const repoRoot: string = path.join(tempRoot, "repo");
    const outsideDirectory: string = path.join(tempRoot, "outside");
    const processDirectory: string = path.join(repoRoot, "projects", "app", "processes");
    const sharedDirectory: string = path.join(repoRoot, "shared");

    await fs.mkdir(processDirectory, { recursive: true });
    await fs.mkdir(sharedDirectory, { recursive: true });
    await fs.mkdir(outsideDirectory, { recursive: true });
    await fs.writeFile(path.join(sharedDirectory, "compose.yaml"), "services:\n  app:\n    image: placeholder\n");
    await fs.writeFile(path.join(outsideDirectory, "compose.yaml"), "services:\n  app:\n    image: escaped\n");

    const nestedOwner: StepOwner = {
        name: "Deploy app",
        path: path.join(processDirectory, "deploy.process.json"),
        rootDirectory: repoRoot,
    };

    const sharedStep: Step<ReleaseSubject> = createStep(
        plugin,
        nestedOwner,
        {
            package: "app",
            composePath: "../../../shared/compose.yaml",
            projectName: "storefront",
        },
    );

    assert.deepEqual(sharedStep.files(), [path.join(sharedDirectory, "compose.yaml")]);

    assert.throws(
        () => createStep(
            plugin,
            nestedOwner,
            {
                package: "app",
                composePath: path.join(sharedDirectory, "compose.yaml"),
                projectName: "storefront",
            },
        ),
        /composePath must be a relative path inside the config repository/,
    );
    assert.throws(
        () => createStep(
            plugin,
            nestedOwner,
            {
                package: "app",
                composePath: "../../../../outside/compose.yaml",
                projectName: "storefront",
            },
        ),
        /resolves outside the config repository\./,
    );

    const directLink: string = path.join(processDirectory, "linked-compose.yaml");
    await fs.symlink(path.join(outsideDirectory, "compose.yaml"), directLink);
    assert.throws(
        () => createStep(
            plugin,
            nestedOwner,
            {
                package: "app",
                composePath: "linked-compose.yaml",
                projectName: "storefront",
            },
        ),
        /must not be a symbolic link\./,
    );

    await fs.symlink(outsideDirectory, path.join(processDirectory, "escaped-dir"));
    assert.throws(
        () => createStep(
            plugin,
            nestedOwner,
            {
                package: "app",
                composePath: "escaped-dir/compose.yaml",
                projectName: "storefront",
            },
        ),
        /resolves outside the config repository\./,
    );
    console.log("PASS\n");
}

// =====================================================================================================================
async function stepDeploysTheSelectedReleasePackage(
    plugin: OciComposeStepPlugin,
    owner: StepOwner,
    composePath: string,
): Promise<void> {
    console.log("2. the step deploys the exact selected image with credentials and uploads the Compose file");

    const repository: FixtureOciPackageRepository = new FixtureOciPackageRepository(
        "registry.example.com:5443",
        {
            userName: "robot",
            password: "s3cr3t",
        },
    );
    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "app",
            name: "acme/storefront",
            packageRepository: repository,
            version: "2.4.1",
        },
        {
            alias: "worker",
            name: "acme/worker",
            packageRepository: repository,
            version: "9.9.9",
        },
    ]);
    const step: Step<ReleaseSubject> = createStep(
        plugin,
        owner,
        {
            package: "app",
            composePath: "compose.yaml",
            projectName: "storefront_prod",
        },
    );
    const command: Command = step.command(release);

    assert.equal(command.executable, "bash");
    assert.equal(command.args.length, 1);
    assert.ok(command.args[0]?.endsWith(path.join("oci-compose", "steps", "deploy", "step.sh")));
    await fs.access(command.args[0] ?? "");
    assert.deepEqual(command.env, {
        DEPLOYMENT_IMAGE: "registry.example.com:5443/acme/storefront:2.4.1",
        DEPLOYMENT_REGISTRY: "registry.example.com:5443",
        COMPOSE_PROJECT_NAME: "storefront_prod",
        DEPLOYMENT_USERNAME: "robot",
        DEPLOYMENT_PASSWORD: "s3cr3t",
    });
    assert.deepEqual(command.secrets, ["DEPLOYMENT_PASSWORD"]);
    assert.deepEqual(command.uploads, [
        {
            source: composePath,
            destination: "compose.yaml",
        },
    ]);

    const pinnedDigest: string = `sha256:${"ef012345".repeat(8)}`;
    const nextRelease: PackagesRelease = new PackagesRelease([
        {
            alias: "app",
            name: "acme/storefront",
            packageRepository: repository,
            version: "2.5.0-12-abc1234",
            digest: pinnedDigest,
        },
    ]);
    const nextCommand: Command = step.command(nextRelease);

    assert.equal(
        nextCommand.env.DEPLOYMENT_IMAGE,
        `registry.example.com:5443/acme/storefront:2.5.0-12-abc1234@${pinnedDigest}`,
    );
    assert.equal(nextCommand.env.COMPOSE_PROJECT_NAME, "storefront_prod");
    console.log("PASS\n");
}

// =====================================================================================================================
function stepSupportsAnonymousRepositories(plugin: OciComposeStepPlugin, owner: StepOwner): void {
    console.log("3. the step omits registry credentials and secret metadata for an anonymous repository");

    const repository: FixtureOciPackageRepository = new FixtureOciPackageRepository("registry.example.com");
    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "app",
            name: "acme/storefront",
            packageRepository: repository,
            version: "2.4.1",
        },
    ]);
    const command: Command = createStep(
        plugin,
        owner,
        {
            package: "app",
            composePath: "compose.yaml",
            projectName: "storefront",
        },
    ).command(release);

    assert.deepEqual(command.env, {
        DEPLOYMENT_IMAGE: "registry.example.com/acme/storefront:2.4.1",
        DEPLOYMENT_REGISTRY: "registry.example.com",
        COMPOSE_PROJECT_NAME: "storefront",
    });
    assert.deepEqual(command.secrets, []);
    console.log("PASS\n");
}

// =====================================================================================================================
function stepRefusesWrongRepositoriesAndUnknownAliases(plugin: OciComposeStepPlugin, owner: StepOwner): void {
    console.log("4. the step refuses a non-OCI repository and an alias that the release does not contain");

    const release: PackagesRelease = new PackagesRelease([
        {
            alias: "app",
            name: "acme/storefront",
            packageRepository: new OtherPackageRepository("id", "elsewhere"),
            version: "2.4.1",
        },
    ]);
    const wrongRepositoryStep: Step<ReleaseSubject> = createStep(
        plugin,
        owner,
        {
            package: "app",
            composePath: "compose.yaml",
            projectName: "storefront",
        },
    );

    assert.throws(
        () => wrongRepositoryStep.command(release),
        /Package repository elsewhere is not an OCI package repository\./,
    );

    const unknownAliasStep: Step<ReleaseSubject> = createStep(
        plugin,
        owner,
        {
            package: "unknown",
            composePath: "compose.yaml",
            projectName: "storefront",
        },
    );

    assert.throws(() => unknownAliasStep.command(release), /no package unknown/);
    console.log("PASS\n");
}

// the whole run of the package's behaviors is one test until its scenarios are split into tests of their own
test("all scenarios", async () => {
    await runScenarios();
});
