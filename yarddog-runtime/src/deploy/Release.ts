import * as actionReferenceModule from "@quantgebra/workdog-config/actions/action-reference.js";
import type {
    ActionProvenanceJsonType,
    ActionReference,
    ResolvedActionBundle,
} from "@quantgebra/workdog-config/actions/action-reference.js";
import type { ActionRegistry } from "@quantgebra/workdog-config/actions/action-registry.js";
import type { CredentialSource } from "@quantgebra/workdog-config/core/credential-source.js";
import * as requiredStringModule from "@quantgebra/workdog-config/core/required-string.js";
import type { Package } from "@quantgebra/yarddog-config/deploy/config/Package.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import * as releaseSubjectModule from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";

// =====================================================================================================================
// runtime context bound onto a Release when a deployment executes against an environment
export type ReleaseDeploymentContextInput = {
    environmentName?: string | null | undefined;
    credentialSource?: CredentialSource | null | undefined;
    resolvedActionsByKey?: ReadonlyMap<string, ResolvedActionBundle> | undefined;
    fallbackActions?: ActionRegistry | null | undefined;
};

// =====================================================================================================================
// a release is a project, a version label that people chose for it, and a version of each package of the project. The
// project is generic over its subject, which is the release itself. Steps see a release as a ReleaseSubject (and
// AutomationSubject).
export class Release implements ReleaseSubject {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // the release that a record stands for, of the project it is of
    public static fromRecord(project: Project<Release>, record: ReleaseRecord): Release {
        const result: Release = new Release(
            project,
            record.version,
            new Map(record.packages.map((item) => [item.alias, item.packageVersion])),
            new Map(record.packages.map((item) => [item.alias, item.packageDigest])),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package of a project at a version and optional digest, as a package of a release
    private static releasePackage(
        alias: string,
        projectPackage: Package,
        version: string,
        digest: string | null,
    ): ReleasePackage {
        const result: ReleasePackage = {
            alias,
            name: projectPackage.name,
            packageRepository: projectPackage.packageRepository,
            version: requiredStringModule.requiredString(version, `version of package ${alias}`).trim(),
            digest,
        };

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the project that the release is of
    public readonly project: Project<Release>;
    // the version of the release, which is a label
    public readonly version: string;
    // the packages of the release by the logical name that the project gives them, each with the version it has here
    public readonly packages: Map<string, ReleasePackage>;
    // server credential store bound for step resolution during deployment execution
    public credentialSource: CredentialSource | null = null;
    // accumulated STEP_OUTPUT values forwarded across steps by ProcessRunner
    public priorOutputs: Readonly<Record<string, string>> = {};
    // target environment name bound during deployment execution
    private environmentName: string | null = null;
    // pre-resolved immutable action bundles keyed by actionReferenceKey(reference)
    private resolvedActionsByKey: ReadonlyMap<string, ResolvedActionBundle> = new Map();
    // fallback local ActionRegistry from the release snapshot or live configuration
    private fallbackActions: ActionRegistry | null = null;

    // -----------------------------------------------------------------------------------------------------------------
    // makes the release from the version (and optional digest) of each package of the project, by logical name
    constructor(
        project: Project<Release>,
        version: string,
        packageVersions: Map<string, string>,
        packageDigests: Map<string, string | null> = new Map(),
    ) {
        const packages: Map<string, ReleasePackage> = new Map();

        for (const alias of packageVersions.keys()) {
            if (!project.packages.has(alias)) {
                throw new Error(`Project "${project.name}" has no package "${alias}", so a release cannot have one.`);
            }
        }

        for (const [alias, projectPackage] of project.packages) {
            const packageVersion: string | undefined = packageVersions.get(alias);

            if (packageVersion === undefined) {
                throw new Error(`A release of project "${project.name}" needs a version of the package "${alias}".`);
            }

            packages.set(
                alias,
                Release.releasePackage(alias, projectPackage, packageVersion, packageDigests.get(alias) ?? null),
            );
        }

        this.project = project;
        this.version = requiredStringModule.requiredString(version, "release version").trim();
        this.packages = packages;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // binds deployment-time credentials, environment name, and pre-resolved action bundles onto the release subject
    public bindDeploymentContext(input: ReleaseDeploymentContextInput): void {
        if (input.environmentName !== undefined) {
            this.environmentName = input.environmentName;
        }

        if (input.credentialSource !== undefined) {
            this.credentialSource = input.credentialSource;
        }

        if (input.resolvedActionsByKey !== undefined) {
            this.resolvedActionsByKey = input.resolvedActionsByKey;
        }

        if (input.fallbackActions !== undefined) {
            this.fallbackActions = input.fallbackActions;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // exposes YARDDOG_RELEASE_VERSION, YARDDOG_PROJECT, YARDDOG_ENVIRONMENT, and YARDDOG_PACKAGE_<ALIAS>_* variables
    public get subjectVariables(): Readonly<Record<string, string>> {
        const result: Record<string, string> = {
            YARDDOG_RELEASE_VERSION: this.version,
            YARDDOG_PROJECT: this.project.name,
        };

        if (this.environmentName !== null && this.environmentName !== "") {
            result.YARDDOG_ENVIRONMENT = this.environmentName;
        }

        for (const [alias, releasePackage] of this.packages) {
            const segment: string = releaseSubjectModule.toPackageVariableSegment(alias);
            result[`YARDDOG_PACKAGE_${segment}_NAME`] = releasePackage.name;
            result[`YARDDOG_PACKAGE_${segment}_VERSION`] = releasePackage.version;

            const digest: string = (releasePackage.digest ?? "").trim();

            if (digest !== "") {
                result[`YARDDOG_PACKAGE_${segment}_DIGEST`] = digest;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves an ActionReference from pre-resolved ActionResolver bundles or the release snapshot's local actions
    public resolveAction(reference: ActionReference): ResolvedActionBundle {
        let result: ResolvedActionBundle | undefined = this.resolvedActionsByKey.get(
            actionReferenceModule.actionReferenceKey(reference),
        );

        if (result === undefined && reference.kind === "local" && this.fallbackActions !== null) {
            if (this.fallbackActions.hasByName(reference.actionName)) {
                const provenance: ActionProvenanceJsonType = {
                    kind: "local",
                    actionName: reference.actionName,
                    repositoryName: null,
                    packageName: null,
                    requestedVersion: null,
                    resolvedVersion: null,
                    integrity: null,
                    requestedRef: null,
                    resolvedCommitSha: null,
                };
                result = this.fallbackActions.getByName(reference.actionName).toResolvedBundle(provenance);
            }
        }

        if (result === undefined) {
            const key: string = actionReferenceModule.actionReferenceKey(reference);
            throw new Error(`Action "${key}" was not resolved before step execution.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package of the release that the project calls by the logical name
    public packageFor(alias: string): ReleasePackage {
        const result: ReleasePackage | undefined = this.packages.get(alias);

        if (result === undefined) {
            throw new Error(
                `The release ${this.version} of project "${this.project.name}" has no package "${alias}". Its packages `
                + `are: ${[...this.packages.keys()].join(", ")}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the version of each package, by logical name
    public packageVersions(): Map<string, string> {
        const result: Map<string, string> = new Map(
            [...this.packages].map(([alias, releasePackage]) => [alias, releasePackage.version]),
        );

        return result;
    }
}
