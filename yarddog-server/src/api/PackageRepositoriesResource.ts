import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { ApiResource } from "./ApiResource.js";
import type { EntityReadmeResponse } from "./ApiResource.js";
import type { ConfiguredPackage, PackageVersions } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/packages/PackageRepository.ts";

// =====================================================================================================================
// a project that uses a package, as the api shows it: which project, and the logical name it gives the package
type PackageUseResponse = {
    project: {
        id: string;
        name: string;
    };
    alias: string;
};

// =====================================================================================================================
// a package that projects take from a package repository, as the api shows it, with the projects that use it
type PackageResponse = {
    name: string;
    usedBy: PackageUseResponse[];
};

// =====================================================================================================================
// what the api says about one package repository: which one, where it is defined, and the packages that projects take
// from it. Where the package repository is, and which environment variables hold its credentials, are not part of it.
export type PackageRepositoryResponse = {
    id: string;
    name: string;
    origin: ConfigSource | null;
    readme: EntityReadmeResponse | null;
    packages: PackageResponse[];
};

// =====================================================================================================================
// the response to a request for the list of package repositories, an object around the list so that more can be added
// beside it
export type PackageRepositoryListResponse = {
    packageRepositories: PackageRepositoryResponse[];
};

// =====================================================================================================================
// the versions of a package, as the api shows them, oldest first, with the latest
export type PackageVersionsResponse = {
    packageName: string;
    versions: string[];
    latest: string | null;
};

// =====================================================================================================================
// the result of asking a package repository for the versions of a package: the versions, that no project uses such a
// package from that repository, or why the repository could not answer
export type PackageVersionsOutcome =
    | {
        kind: "ok";
        body: PackageVersionsResponse;
    }
    | {
        kind: "not_found";
    }
    | {
        kind: "unavailable";
        message: string;
    };

// =====================================================================================================================
// the package repositories under /api/package-repositories, which tell where packages come from: GET / lists them
// sorted by name with the packages that projects take from each, GET /{id} shows one, and GET
// /{id}/packages/{name}/versions asks the package repository for the versions of a package that a project takes from
// it, which answers 502 when the package repository cannot say; each answers 404 for something that is not there
export class PackageRepositoriesResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/package-repositories";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get(
            "/:repositoryId",
            (request: express.Request, response: express.Response) => this.show(request, response),
        );
        router.get(
            "/:repositoryId/packages/:packageName/versions",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.versions(request, response).catch(next);
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every package repository, sorted by name, with the packages that projects draw from each
    public listRepositories(): PackageRepositoryListResponse {
        return {
            packageRepositories: this.deployServer.packageRepositories.all().map(
                (item) => this.describeRepository(item),
            ),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks a package repository for the versions of a package that at least one project draws from it
    public async findPackageVersions(repositoryId: string, packageName: string): Promise<PackageVersionsOutcome> {
        let result: PackageVersionsOutcome;
        let repository: PackageRepository | undefined = undefined;

        if (this.deployServer.packageRepositories.hasById(repositoryId)) {
            repository = this.deployServer.packageRepositories.getById(repositoryId);
        }

        const isConfiguredPackage: boolean = repository !== undefined
            && this.deployServer.packageCatalog.find(repository, packageName) !== undefined;

        if (repository !== undefined && isConfiguredPackage) {
            const versionsResult: PackageVersions = await this.deployServer.packageCatalog.versionsOf(
                repository,
                packageName,
            );

            if (versionsResult.problem === null) {
                result = {
                    kind: "ok",
                    body: {
                        packageName,
                        versions: versionsResult.versions,
                        latest: versionsResult.latest,
                    },
                };
            }
            else {
                result = {
                    kind: "unavailable",
                    message: versionsResult.problem,
                };
            }
        }
        else {
            result = { kind: "not_found" };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every package repository, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listRepositories());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a package repository that the api shows
    private describeRepository(repository: PackageRepository): PackageRepositoryResponse {
        return {
            id: repository.id,
            name: repository.name,
            origin: this.deployServer.originOf(this.deployServer.packageRepositories.sources.fileOf(repository.id)),
            readme: this.readmeResponseOf(repository.readme),
            packages: this.deployServer.packageCatalog.packagesIn(repository).map((item: ConfiguredPackage) => ({
                name: item.name,
                usedBy: item.usedBy.map((use) => ({
                    project: {
                        id: use.projectId,
                        name: use.projectName,
                    },
                    alias: use.alias,
                })),
            })),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{id}: one package repository, or 404 for an id that none has
    private show(request: express.Request, response: express.Response): void {
        const id: string = String(request.params.repositoryId);

        if (this.deployServer.packageRepositories.hasById(id)) {
            response.json(this.describeRepository(this.deployServer.packageRepositories.getById(id)));
        }
        else {
            ApiResource.notFound(response);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{id}/packages/{name}/versions: the versions that the package repository has of the package, which only a
    // package that a project takes from it can be asked about
    private async versions(request: express.Request, response: express.Response): Promise<void> {
        const id: string = String(request.params.repositoryId);
        const name: string = String(request.params.packageName);
        const outcome: PackageVersionsOutcome = await this.findPackageVersions(id, name);

        if (outcome.kind === "ok") {
            response.json(outcome.body);
        }
        else if (outcome.kind === "unavailable") {
            response.status(502).json({
                error: "versions_unavailable",
                message: outcome.message,
            });
        }
        else {
            ApiResource.notFound(response);
        }
    }
}
