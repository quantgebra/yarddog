import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type {
    ConfiguredPackage,
    PackageUse,
    PackageVersions,
} from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";
import { PageResource } from "../ui/PageResource.js";
import type { EntityReadmeView } from "../ui/PageResource.js";

// =====================================================================================================================
// one row of the list of package repositories
type RepositoryRowView = {
    id: string | null;
    name: string;
    isBroken: boolean;
    problem: string | null;
    repositoryWebUrl: string | null;
    packageCount: number;
    projectCount: number;
    origin: ConfigSource | null;
};

// =====================================================================================================================
// a package that projects take from a package repository, with the address of the page of its versions
type PackageView = {
    name: string;
    versionsPath: string;
    packageWebUrl: string | null;
    usedBy: PackageUse[];
};

// =====================================================================================================================
// what the page of one package repository is shown with
type RepositoryModel = {
    id: string;
    name: string;
    origin: ConfigSource | null;
    readme: EntityReadmeView | null;
    isReadmeSelected: boolean;
    repositoryWebUrl: string | null;
    credentialName: string | null;
    isCredentialAdded: boolean;
    canAddCredential: boolean;
    packages: PackageView[];
};

// =====================================================================================================================
// what the page of the versions of a package is shown with: the versions newest first, with the latest marked, or why
// they could not be read
type VersionsModel = {
    repositoryId: string;
    repositoryName: string;
    packageName: string;
    packageWebUrl: string | null;
    usedBy: PackageUse[];
    versions: { version: string; isLatest: boolean; versionWebUrl: string | null }[];
    versionCount: number;
    problem: string | null;
};

// =====================================================================================================================
// the package repositories under /package-repositories, which tell where packages come from: the list of them, the page
// of one with the packages that projects take from it, and the page of a package with the versions that the package
// repository has of it, which it is asked for when the page is shown
export class PackageRepositoriesPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/package-repositories";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get("/:repositoryId", (request: express.Request, response: express.Response) => {
            this.show(request, response);
        });
        router.get(
            "/:repositoryId/packages/:packageName",
            this.createRequestHandler((request, response) => this.versions(request, response)),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every package repository
    private list(_request: express.Request, response: express.Response): void {
        const rows: RepositoryRowView[] = this.deployServer.packageRepositories.all().map((repository) => {
            const packages: ConfiguredPackage[] = this.deployServer.packageCatalog.packagesIn(repository);
            const projects: Set<string> = new Set(packages.flatMap((item) => item.usedBy.map((use) => use.projectId)));

            return {
                id: repository.id,
                name: repository.name,
                isBroken: false,
                problem: null,
                repositoryWebUrl: repository.repositoryWebUrl(),
                packageCount: packages.length,
                projectCount: projects.size,
                origin: this.originOf(repository),
            };
        });

        for (const brokenRepo of this.deployServer.liveConfiguration.broken.packageRepositories) {
            rows.push({
                id: brokenRepo.id,
                name: brokenRepo.name,
                isBroken: true,
                problem: brokenRepo.problem,
                repositoryWebUrl: null,
                packageCount: 0,
                projectCount: 0,
                origin: this.deployServer.originOf(brokenRepo.file),
            });
        }

        rows.sort((left, right) => left.name.localeCompare(right.name));

        this.send(
            response,
            "package-repositories",
            {
                title: "Package repositories",
                section: "package-repositories",
                isLive: false,
            },
            { repositories: rows },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where the file that defines a package repository is
    private originOf(repository: PackageRepository): ConfigSource | null {
        return this.deployServer.originOf(this.deployServer.packageRepositories.sources.fileOf(repository.id));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{repositoryId}: one package repository, or the page for something not found
    private show(request: express.Request, response: express.Response): void {
        const id: string = String(request.params.repositoryId);

        if (this.deployServer.packageRepositories.hasById(id)) {
            const repository: PackageRepository = this.deployServer.packageRepositories.getById(id);
            const credentialName: string | null = repository.credentialName();
            const problem: string | null = this.deployServer.credentialService?.problemOf(repository) ?? null;
            const isCredentialNeeded: boolean = credentialName !== null;
            const isAdministrator: boolean = this.userMenu(response)?.isAdministrator === true;
            const model: RepositoryModel = {
                id: repository.id,
                name: repository.name,
                origin: this.originOf(repository),
                readme: this.readmeViewOf(repository.readme),
                isReadmeSelected: this.isReadmeTabSelected(request, repository.readme !== null),
                repositoryWebUrl: repository.repositoryWebUrl(),
                credentialName: credentialName,
                isCredentialAdded: isCredentialNeeded && problem === null,
                canAddCredential: isCredentialNeeded && problem !== null && isAdministrator,
                packages: this.deployServer.packageCatalog.packagesIn(repository).map((item) => ({
                    name: item.name,
                    versionsPath: `/package-repositories/${repository.id}/packages/${encodeURIComponent(item.name)}`,
                    packageWebUrl: repository.packageWebUrl(item.name),
                    usedBy: item.usedBy,
                })),
            };

            this.send(
                response,
                "package-repository",
                {
                    title: repository.name,
                    section: "package-repositories",
                    isLive: false,
                },
                model,
            );
        }
        else {
            this.notFound(response, "package repository");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{repositoryId}/packages/{packageName}: the versions that the package repository has of a package that a
    // project takes from it, or the page for something not found
    private async versions(request: express.Request, response: express.Response): Promise<void> {
        const id: string = String(request.params.repositoryId);
        const name: string = String(request.params.packageName);
        let repository: PackageRepository | undefined = undefined;

        if (this.deployServer.packageRepositories.hasById(id)) {
            repository = this.deployServer.packageRepositories.getById(id);
        }

        let configuredPackage: ConfiguredPackage | undefined = undefined;

        if (repository !== undefined) {
            configuredPackage = this.deployServer.packageCatalog.find(repository, name);
        }

        if (repository === undefined || configuredPackage === undefined) {
            this.notFound(response, "package");
        }
        else {
            const activeRepository: PackageRepository = repository;
            const result: PackageVersions = await this.deployServer.packageCatalog.versionsOf(activeRepository, name);
            const model: VersionsModel = {
                repositoryId: activeRepository.id,
                repositoryName: activeRepository.name,
                packageName: name,
                packageWebUrl: activeRepository.packageWebUrl(name),
                usedBy: configuredPackage.usedBy,
                versions: [...result.versions].reverse().map((version) => ({
                    version,
                    isLatest: version === result.latest,
                    versionWebUrl: activeRepository.packageVersionWebUrl(name, version),
                })),
                versionCount: result.versions.length,
                problem: result.problem,
            };

            this.send(
                response,
                "package-versions",
                {
                    title: name,
                    section: "package-repositories",
                    isLive: false,
                },
                model,
            );
        }
    }
}
