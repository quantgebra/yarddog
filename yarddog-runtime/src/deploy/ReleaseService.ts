import * as crypto from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import type { ConfigSnapshot } from "@quantgebra/yarddog-config/deploy/config/ConfigSnapshot.ts";
import type { ReleaseConfiguration } from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type {
    PackageRepositoryReadiness,
} from "@quantgebra/yarddog-runtime/deploy/PackageRepositoryReadiness.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { ProjectsSource } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { BrokenProject, ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";

// =====================================================================================================================
// the longest version label of a release
const MAXIMUM_LABEL_LENGTH: number = 100;

// =====================================================================================================================
// canonical sha256 content digest format (sha256:<64 hex characters>)
const SHA256_DIGEST_REGEXP: RegExp = /^sha256:[0-9a-f]{64}$/i;

// =====================================================================================================================
// validated package versions and optional sha256 digests keyed by project package alias
type NamedVersionsAndDigests = {
    versions: Map<string, string>;
    digests: Map<string, string | null>;
};

// =====================================================================================================================
// what is asked for when a release is made: the project (by UUID in projectId or by name/UUID in project); the version
// label, which defaults to the primary package's clean version tag when omitted; the version of every package by alias
// (optionally with @sha256:<64 hex> shorthand); optional explicit packageDigests by alias; and an optional release note
export type ReleaseParameters = {
    projectId?: string | undefined;
    project?: string | undefined;
    version?: string | undefined;
    packageVersions?: Record<string, string> | undefined;
    packageDigests?: Record<string, string> | undefined;
    note?: string | undefined;
};

// =====================================================================================================================
// makes releases: the versions (and optional immutable content digests) of the packages of a project that are deployed
// together under a version label
export class ReleaseService {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the projects that releases are made of
    private readonly source: ProjectsSource;
    // takes the snapshots of the configuration that releases are made with
    private readonly releaseConfiguration: ReleaseConfiguration;
    // tells whether a package repository can be used, null for a server that cannot tell
    private readonly packageReadiness: PackageRepositoryReadiness | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        source: ProjectsSource,
        releaseConfiguration: ReleaseConfiguration,
        packageReadiness: PackageRepositoryReadiness | null = null,
    ) {
        this.source = source;
        this.releaseConfiguration = releaseConfiguration;
        this.packageReadiness = packageReadiness;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves any omitted package digests from repositories that support manifest digest lookup (such as OCI
    // registries), outside any database transaction so network calls never hold a SQLite transaction open
    public async resolveMissingDigests(actor: Actor, input: ReleaseParameters): Promise<ReleaseParameters> {
        const project: Project<Release> = this.resolveProject(input);

        if (!actor.can("deploy", AuthorizationTarget.fromProject(project))) {
            throw new DeployError("forbidden", `You may not make releases of the project "${project.name}".`);
        }

        this.checkReadiness(project);

        const parsed: NamedVersionsAndDigests = this.namedVersionsAndDigestsOf(project, input);
        const cleanVersions: Record<string, string> = Object.fromEntries(parsed.versions);
        const resolvedDigests: Record<string, string> = {};

        for (const [alias, existingDigest] of parsed.digests) {
            if (existingDigest !== null) {
                resolvedDigests[alias] = existingDigest;
            }
        }

        const lookups: Promise<void>[] = [...project.packages].map(async ([alias, projectPackage]): Promise<void> => {
            if (resolvedDigests[alias] === undefined) {
                const version: string = parsed.versions.get(alias) ?? "";

                try {
                    const lookedUp: string | null = await projectPackage.packageRepository.resolvePackageDigest(
                        projectPackage.name,
                        version,
                    );

                    if (lookedUp !== null) {
                        resolvedDigests[alias] = lookedUp.toLowerCase();
                    }
                }
                catch (error) {
                    const message: string = error instanceof Error ? error.message : String(error);
                    const isUnreachable: boolean = message.startsWith("Could not reach ");

                    if (!isUnreachable) {
                        throw new DeployError("invalid_request", message);
                    }
                }
            }
        });

        await Promise.all(lookups);

        const result: ReleaseParameters = {
            ...input,
            projectId: project.id,
            packageVersions: cleanVersions,
            packageDigests: resolvedDigests,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the release that is asked for, in the caller's transaction, and records who made it: the snapshot of the
    // files that the project runs with now, and the version (plus optional digest) of every package
    public async createRelease(
        entityManager: EntityManager,
        actor: Actor,
        input: ReleaseParameters,
    ): Promise<ReleaseRecord> {
        const project: Project<Release> = this.resolveProject(input);

        if (!actor.can("deploy", AuthorizationTarget.fromProject(project))) {
            throw new DeployError("forbidden", `You may not make releases of the project "${project.name}".`);
        }

        this.checkReadiness(project);

        const parsed: NamedVersionsAndDigests = this.namedVersionsAndDigestsOf(project, input);
        const versions: Map<string, string> = parsed.versions;
        const digests: Map<string, string | null> = parsed.digests;
        const label: string = (input.version ?? "").trim() || (versions.get(project.primaryPackageAlias()) ?? "");

        if (label === "" || label.length > MAXIMUM_LABEL_LENGTH || /[\u0000-\u001f]/.test(label)) {
            throw new DeployError(
                "invalid_request",
                `A release version is 1 to ${MAXIMUM_LABEL_LENGTH} characters, without control characters.`,
            );
        }

        const existingRelease: ReleaseRecord | null = await ReleaseRecord.findByProjectAndVersion(
            entityManager,
            project.id,
            label,
        );

        if (existingRelease !== null) {
            throw new DeployError(
                "conflict",
                `The project "${project.name}" already has a release ${label}. A release is never changed: give the `
                + "new versions another release version.",
                existingRelease.id,
            );
        }

        const snapshot: ConfigSnapshot = await this.releaseConfiguration.snapshotOf(entityManager, project);
        const result: ReleaseRecord = ReleaseRecord.create(
            entityManager,
            {
                id: crypto.randomUUID(),
                projectId: project.id,
                projectName: project.name,
                version: label,
                createdAt: new Date(),
                createdBy: actor.userId,
                createdByName: actor.displayName,
                note: (input.note ?? "").trim() || null,
                configHash: snapshot.hash,
                configOrigins: this.releaseConfiguration.originsNow(),
                packages: [...project.packages].map(([alias, projectPackage]) => ({
                    alias,
                    packageName: projectPackage.name,
                    packageRepositoryId: projectPackage.packageRepository.id,
                    packageVersion: versions.get(alias) ?? "",
                    packageDigest: digests.get(alias) ?? null,
                })),
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves a project by UUID (projectId) or by UUID / exact project name (project)
    private resolveProject(input: ReleaseParameters): Project<Release> {
        const projects: ProjectRegistry<Release> = this.source.projects;
        const rawProjectId: string = (input.projectId ?? "").trim();
        const rawProjectRef: string = (input.project ?? "").trim();
        const lookup: string = rawProjectId !== "" ? rawProjectId : rawProjectRef;

        if (lookup === "") {
            throw new DeployError("invalid_request", "projectId or project is needed.");
        }

        let result: Project<Release> | undefined = undefined;

        if (projects.has(lookup)) {
            result = projects.get(lookup);
        }
        else {
            result = projects.all().find((candidate) => candidate.name === lookup);
        }

        if (result === undefined) {
            const brokenProject: BrokenProject | null = this.findBrokenProject(lookup);

            if (brokenProject !== null) {
                throw new DeployError(
                    "refused",
                    `No release of the project "${brokenProject.name}" can be made while its configuration has an `
                    + `error: ${brokenProject.problem}`,
                );
            }

            throw new DeployError("not_found", "There is no such project.");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds a broken project definition by UUID or exact project name when partial configuration loading isolated it
    private findBrokenProject(lookup: string): BrokenProject | null {
        let result: BrokenProject | null = null;
        const brokenProjects: BrokenProject[] = this.source.broken?.projects ?? [];
        const byId: BrokenProject | undefined = brokenProjects.find(
            (candidate) => candidate.id !== null && candidate.id === lookup,
        );

        if (byId !== undefined) {
            result = byId;
        }
        else {
            const byName: BrokenProject | undefined = brokenProjects.find((candidate) => candidate.name === lookup);

            if (byName !== undefined) {
                result = byName;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // refuses the release when a package repository that the project takes packages from cannot be used yet, such as
    // when the credential that it logs in with has not been added. Said now, with what to do, and not as the failure of
    // a request to the repository.
    private checkReadiness(project: Project<Release>): void {
        if (this.packageReadiness !== null) {
            const repositories: Set<PackageRepository> = new Set(
                [...project.packages.values()].map((projectPackage) => projectPackage.packageRepository),
            );
            const problems: string[] = [];

            for (const repository of repositories) {
                const problem: string | null = this.packageReadiness.problemOf(repository);

                if (problem !== null) {
                    problems.push(problem);
                }
            }

            if (problems.length > 0) {
                throw new DeployError(
                    "refused",
                    `No release of the project "${project.name}" can be made yet: ${problems.join(" ")}`,
                );
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // validates package versions (splitting any tag@sha256:... shorthand) and optional explicit packageDigests
    private namedVersionsAndDigestsOf(project: Project<Release>, input: ReleaseParameters): NamedVersionsAndDigests {
        const versions: Map<string, string> = new Map();
        const digests: Map<string, string | null> = new Map();

        for (const [alias, rawValue] of Object.entries(input.packageVersions ?? {})) {
            if (!project.packages.has(alias)) {
                throw new DeployError(
                    "invalid_request",
                    `Project "${project.name}" has no package "${alias}". Its packages are: `
                    + `${[...project.packages.keys()].join(", ")}.`,
                );
            }

            const trimmed: string = rawValue.trim();
            const atIndex: number = trimmed.indexOf("@");

            if (atIndex > 0) {
                const versionPart: string = trimmed.slice(0, atIndex).trim();
                const digestPart: string = this.validateDigest(alias, trimmed.slice(atIndex + 1));

                versions.set(alias, versionPart);
                digests.set(alias, digestPart);
            }
            else {
                versions.set(alias, trimmed);
                digests.set(alias, null);
            }
        }

        for (const [alias, rawDigest] of Object.entries(input.packageDigests ?? {})) {
            if (!project.packages.has(alias)) {
                throw new DeployError(
                    "invalid_request",
                    `Project "${project.name}" has no package "${alias}". Its packages are: `
                    + `${[...project.packages.keys()].join(", ")}.`,
                );
            }

            const trimmedDigest: string = rawDigest.trim();

            if (trimmedDigest !== "") {
                const normalizedDigest: string = this.validateDigest(alias, trimmedDigest);
                const inlineDigest: string | null = digests.get(alias) ?? null;

                if (inlineDigest !== null && inlineDigest !== normalizedDigest) {
                    throw new DeployError(
                        "invalid_request",
                        `Conflicting digests were given for package "${alias}".`,
                    );
                }

                digests.set(alias, normalizedDigest);
            }
        }

        const packageAliases: string[] = [...project.packages.keys()];
        const unnamedAliases: string[] = packageAliases.filter((alias) => (versions.get(alias) ?? "") === "");

        if (unnamedAliases.length > 0) {
            throw new DeployError(
                "invalid_request",
                `Name the version of every package of the release; none is named for ${unnamedAliases.join(", ")}.`,
            );
        }

        for (const [alias, version] of versions) {
            if (version.length > MAXIMUM_LABEL_LENGTH || /[\u0000-\u001f]/.test(version)) {
                throw new DeployError(
                    "invalid_request",
                    `The version of ${alias} is 1 to ${MAXIMUM_LABEL_LENGTH} characters, without control characters.`,
                );
            }
        }

        return {
            versions,
            digests,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks and normalizes a sha256:<64 hex> package digest
    private validateDigest(alias: string, rawDigest: string): string {
        const normalized: string = rawDigest.trim().toLowerCase();

        if (!SHA256_DIGEST_REGEXP.test(normalized)) {
            throw new DeployError(
                "invalid_request",
                `The digest of ${alias} must be sha256:<64 hex characters>.`,
            );
        }

        return normalized;
    }
}
