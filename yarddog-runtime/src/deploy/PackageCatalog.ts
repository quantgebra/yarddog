import type { BrokenConfiguration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";

// =====================================================================================================================
// how long to wait for a package repository to list the versions of a package, which is a request to another machine
const VERSIONS_TIMEOUT_MILLISECONDS: number = 15_000;

// =====================================================================================================================
// a project that uses a package, and the logical name that the project gives it
export type PackageUse = {
    projectId: string;
    projectName: string;
    alias: string;
};

// =====================================================================================================================
// where the services find the projects when they need them: the configuration in use, which may be replaced while the
// server runs
export type ProjectsSource = {
    readonly projects: ProjectRegistry<Release>;
    readonly broken?: BrokenConfiguration | undefined;
};

// =====================================================================================================================
// a package that some project is configured to take from a package repository, with the projects that use it
export type ConfiguredPackage = {
    name: string;
    usedBy: PackageUse[];
};

// =====================================================================================================================
// the versions that a package repository has of a package, or why they could not be read. The versions are in the order
// that the package repository lists them, the oldest first, so the last one is the latest.
export type PackageVersions = {
    versions: string[];
    latest: string | null;
    problem: string | null;
};

// =====================================================================================================================
// what is known about the packages that the configuration takes from package repositories: the packages that projects
// name, which is all that can be asked about, and the versions that a package repository has of one. A package that no
// project names cannot be asked about, so the server cannot be used to look up whatever a person types in an address.
export class PackageCatalog {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the projects, which name the packages
    private readonly source: ProjectsSource;
    // how long to wait for a package repository to list versions
    private readonly timeoutMilliseconds: number;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(source: ProjectsSource, timeoutMilliseconds: number = VERSIONS_TIMEOUT_MILLISECONDS) {
        this.source = source;
        this.timeoutMilliseconds = timeoutMilliseconds;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the packages that projects take from the package repository, sorted by name, each with the projects that use it
    public packagesIn(repository: PackageRepository): ConfiguredPackage[] {
        const byName: Map<string, PackageUse[]> = new Map();

        for (const project of this.source.projects.all()) {
            for (const [alias, projectPackage] of project.packages) {
                if (projectPackage.packageRepository.id === repository.id) {
                    const uses: PackageUse[] = byName.get(projectPackage.name) ?? [];

                    uses.push({
                        projectId: project.id,
                        projectName: project.name,
                        alias,
                    });
                    byName.set(projectPackage.name, uses);
                }
            }
        }

        return [...byName.entries()]
            .sort(([first], [second]) => first.localeCompare(second))
            .map(([name, usedBy]) => ({
                name,
                usedBy,
            }));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the configured package of the package repository with the name, undefined when no project takes such a package
    // from it
    public find(repository: PackageRepository, packageName: string): ConfiguredPackage | undefined {
        return this.packagesIn(repository).find((item) => item.name === packageName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks the package repository for the versions it has of a package, which can fail or take long: a package
    // repository that cannot be reached, or that does not answer in time, or whose credentials are missing, is the
    // problem that is returned, and not an error
    public async versionsOf(repository: PackageRepository, packageName: string): Promise<PackageVersions> {
        let result: PackageVersions = {
            versions: [],
            latest: null,
            problem: null,
        };
        let timer: NodeJS.Timeout | undefined = undefined;

        try {
            const timeout: Promise<never> = new Promise((_resolve, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`${repository.name} did not answer in time.`)),
                    this.timeoutMilliseconds,
                );
            });
            const versions: string[] = await Promise.race([repository.packageVersions(packageName), timeout]);

            result = {
                versions,
                latest: versions[versions.length - 1] ?? null,
                problem: null,
            };
        }
        catch (error) {
            result = {
                versions: [],
                latest: null,
                problem: error instanceof Error ? error.message : String(error),
            };
        }
        finally {
            clearTimeout(timer);
        }

        return result;
    }
}
