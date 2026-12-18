import type { Package } from "@quantgebra/yarddog-config/deploy/config/Package.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { ReleasePackage, ReleaseSubject } from "@quantgebra/yarddog-config/deploy/config/ReleaseSubject.ts";
import type { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import * as requiredStringModule from "@quantgebra/yarddog-config/utils/requiredString.ts";

// =====================================================================================================================
// a release is a project, a version label that people chose for it, and a version of each package of the project. The
// project is generic over its subject, which is the release itself. The steps in plugins see a release only as the
// ReleaseSubject it implements.
export class Release implements ReleaseSubject {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the release that a record stands for, of the project it is of
    public static fromRecord(project: Project<Release>, record: ReleaseRecord): Release {
        return new Release(
            project,
            record.version,
            new Map(record.packages.map((item) => [item.alias, item.packageVersion])),
            new Map(record.packages.map((item) => [item.alias, item.packageDigest])),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package of a project at a version and optional digest, as a package of a release
    private static releasePackage(
        alias: string,
        projectPackage: Package,
        version: string,
        digest: string | null,
    ): ReleasePackage {
        return {
            alias,
            name: projectPackage.name,
            packageRepository: projectPackage.packageRepository,
            version: requiredStringModule.requiredString(version, `version of package ${alias}`).trim(),
            digest,
        };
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
        return new Map([...this.packages].map(([alias, releasePackage]) => [alias, releasePackage.version]));
    }
}
