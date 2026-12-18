import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { ConfigOrigin } from "@quantgebra/yarddog-runtime/deploy/ConfigOrigin.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import type { ConfigSnapshotEntry } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { ReleaseParameters } from "@quantgebra/yarddog-runtime/deploy/ReleaseService.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// a package of a release as the api shows it: the logical name that the project gives it, its name, the version tag the
// release has of it, and its pinned content digest when present
type ReleasePackageResponse = {
    alias: string;
    name: string;
    version: string;
    digest?: string;
};

// =====================================================================================================================
// a deployment of a release as the api shows it inside the release
type ReleaseDeploymentResponse = {
    id: string;
    status: RunStatus;
    environment: {
        id: string;
        name: string | null;
    };
    stage: string;
    requestedAt: string;
};

// =====================================================================================================================
// the configuration a release runs with: the hash of the snapshot that was taken when the release was made, and, when
// the release is shown on its own, the files in it (a release from before snapshots were kept has no hash)
type ReleaseConfigResponse = {
    hash: string | null;
    origins: ConfigOrigin[] | null;
    isChangedSince?: boolean | null;
    files?: ConfigSnapshotEntry[];
};

// =====================================================================================================================
// what the api says about one release: which version of which project, who made it and when, what they wrote about it,
// and the version of each package it has; shown on its own, also the deployments of it
export type ReleaseResponse = {
    id: string;
    version: string;
    project: {
        id: string;
        name: string | null;
    };
    createdAt: string;
    createdBy: {
        id: string;
        name: string;
    };
    note: string | null;
    config: ReleaseConfigResponse;
    packages: ReleasePackageResponse[];
    deployments?: ReleaseDeploymentResponse[];
};

// =====================================================================================================================
// the response to a request for the list of releases, an object around the list so that more can be added beside it
export type ReleaseListResponse = {
    releases: ReleaseResponse[];
};

// =====================================================================================================================
// the releases under /api/releases, which tell what can be deployed and, by POST, make a release: GET / lists the most
// recent ones, the latest first, narrowed with projectId and limited with limit (1 to 200, 50 when left out); GET /{id}
// shows one with its deployments; POST / makes one from {"projectId", "version"?, "packageVersions"?: {alias: version},
// "note"?}, answering 201 with it. A package without a version gets the latest in its package repository, and the
// version is the first package's when it is left out. A refusal says which kind and why: 400 for a request that is not
// right, 403, 404, 409 when the version exists already (with the id of that release), and 422.
export class ReleasesResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/releases";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request, response, next) => {
            this.list(request, response).catch(next);
        });
        router.get("/:releaseId", (request, response, next) => {
            this.show(request, response).catch(next);
        });
        router.post("/", (request, response, next) => {
            this.create(request, response).catch(next);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists the most recent releases in the caller's transaction, optionally filtered by projectId
    public async listReleases(
        entityManager: EntityManager,
        projectId: string | undefined,
        limit: number,
    ): Promise<ReleaseListResponse> {
        const releases: ReleaseRecord[] = await ReleaseRecord.listRecent(entityManager, projectId, limit);

        return {
            releases: releases.map((releaseRecord) => this.describeRelease(releaseRecord)),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds one release with its snapshot files and deployments in the caller's transaction; null when unknown
    public async findRelease(entityManager: EntityManager, releaseId: string): Promise<ReleaseResponse | null> {
        const result: ReleaseResponse | null = await this.releaseResponseOf(entityManager, releaseId);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes a release in the caller's transaction and describes it
    public async createRelease(
        entityManager: EntityManager,
        actor: Actor,
        parameters: ReleaseParameters,
    ): Promise<ReleaseResponse> {
        const releaseRecord: ReleaseRecord = await this.deployServer.releaseService.createRelease(
            entityManager,
            actor,
            parameters,
        );
        const result: ReleaseResponse = this.describeRelease(releaseRecord);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the most recent releases that fit the query parameters
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const limit: number | null = ApiResource.limitOf(request);

        if (limit === null) {
            ApiResource.badRequest(response, "limit must be a whole number from 1 to 200");
        }
        else {
            const rawProject: string | undefined = ApiResource.textOf(request, "projectId")
                ?? ApiResource.textOf(request, "project");
            const resolvedProjectId: string | undefined = this.resolveOptionalProjectId(rawProject);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const body: ReleaseListResponse = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.listReleases(entityManager, resolvedProjectId, limit),
            );

            response.json(body);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a release that the api shows
    private describeRelease(releaseRecord: ReleaseRecord): ReleaseResponse {
        return {
            id: releaseRecord.id,
            version: releaseRecord.version,
            project: {
                id: releaseRecord.projectId,
                name: this.projectName(releaseRecord.projectId),
            },
            createdAt: releaseRecord.createdAt.toISOString(),
            createdBy: {
                id: releaseRecord.createdBy,
                name: releaseRecord.createdByName,
            },
            note: releaseRecord.note,
            config: {
                hash: releaseRecord.configHash === "" ? null : releaseRecord.configHash,
                origins: releaseRecord.configOrigins,
            },
            packages: releaseRecord.packages.map((item) => {
                const pkg: ReleasePackageResponse = {
                    alias: item.alias,
                    name: item.packageName,
                    version: item.packageVersion,
                };

                if (item.packageDigest !== null) {
                    pkg.digest = item.packageDigest;
                }

                return pkg;
            }),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves an optional project query filter by UUID or exact project name
    private resolveOptionalProjectId(reference: string | undefined): string | undefined {
        let result: string | undefined = reference;

        if (reference !== undefined && !this.deployServer.projects.has(reference)) {
            const byName: { id: string } | undefined = this.deployServer.projects
                .all()
                .find((project) => project.name === reference);

            if (byName !== undefined) {
                result = byName.id;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name that the project with the id has in the configuration now, null when there is none
    private projectName(projectId: string): string | null {
        let result: string | null = null;

        if (this.deployServer.projects.has(projectId)) {
            result = this.deployServer.projects.get(projectId).name;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{releaseId}: one release with its deployments, or 404 for an id that no release has
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const releaseId: string = String(request.params.releaseId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const body: ReleaseResponse | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.releaseResponseOf(entityManager, releaseId),
        );

        if (body === null) {
            ApiResource.notFound(response);
        }
        else {
            response.json(body);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release with its deployments as the api shows it, read in the transaction of the request; null for an id
    // that no release has
    private async releaseResponseOf(entityManager: EntityManager, releaseId: string): Promise<ReleaseResponse | null> {
        let result: ReleaseResponse | null = null;
        const releaseRecord: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, releaseId);

        if (releaseRecord !== null) {
            const deployments: DeploymentRecord[] = await DeploymentRecord.listByRelease(
                entityManager,
                releaseRecord.id,
            );
            const snapshot: ConfigSnapshotRecord | null = await ConfigSnapshotRecord.findByHash(
                entityManager,
                releaseRecord.configHash,
            );
            const description: ReleaseResponse = this.describeRelease(releaseRecord);
            result = {
                ...description,
                config: {
                    ...description.config,
                    isChangedSince: this.isConfigChanged(releaseRecord),
                    files: snapshot?.entries ?? [],
                },
                deployments: deployments.map((deployment) => ({
                    id: deployment.id,
                    status: deployment.status,
                    environment: {
                        id: deployment.environmentId,
                        name: this.environmentName(deployment.environmentId),
                    },
                    stage: deployment.stage,
                    requestedAt: deployment.requestedAt.toISOString(),
                })),
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the files that the project runs with now are not the ones the release was made with; null when that
    // cannot be told (the release has no snapshot, the project is no longer configured, or its files cannot be read)
    private isConfigChanged(releaseRecord: ReleaseRecord): boolean | null {
        let result: boolean | null = null;

        if (releaseRecord.configHash !== "" && this.deployServer.projects.has(releaseRecord.projectId)) {
            const currentHash: string | null = this.deployServer.releaseConfiguration.currentHashOf(
                this.deployServer.projects.get(releaseRecord.projectId),
            );

            if (currentHash !== null) {
                result = currentHash !== releaseRecord.configHash;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name that the environment with the id has in the configuration now, null when there is none
    private environmentName(environmentId: string): string | null {
        let result: string | null = null;

        if (this.deployServer.environments.hasById(environmentId)) {
            result = this.deployServer.environments.getById(environmentId).name;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: makes a release of the project, for the person or API key making the request
    private async create(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const body: Record<string, unknown> = request.body ?? {};
        const packageVersions: unknown = body.packageVersions;
        const packageDigests: unknown = body.packageDigests;
        const isVersionsMap: boolean = typeof packageVersions === "object"
            && packageVersions !== null
            && !Array.isArray(packageVersions)
            && Object.values(packageVersions as Record<string, unknown>).every((val) => typeof val === "string");
        const isDigestsMap: boolean = typeof packageDigests === "object"
            && packageDigests !== null
            && !Array.isArray(packageDigests)
            && Object.values(packageDigests as Record<string, unknown>).every((val) => typeof val === "string");
        const hasProjectId: boolean = typeof body.projectId === "string";
        const hasProjectRef: boolean = typeof body.project === "string";
        const doesProjectIdTypeFit: boolean = body.projectId === undefined || hasProjectId;
        const doesProjectTypeFit: boolean = body.project === undefined || hasProjectRef;
        const isProjectGiven: boolean = hasProjectId || hasProjectRef;
        const doesVersionFit: boolean = body.version === undefined || typeof body.version === "string";
        const doesNoteFit: boolean = body.note === undefined || typeof body.note === "string";
        const doesVersionsFit: boolean = packageVersions === undefined || isVersionsMap;
        const doesDigestsFit: boolean = packageDigests === undefined || isDigestsMap;

        try {
            if (actor === null) {
                throw new DeployError("forbidden", "Log in to make a release.");
            }

            if (
                !isProjectGiven
                || !doesProjectIdTypeFit
                || !doesProjectTypeFit
                || !doesVersionFit
                || !doesNoteFit
                || !doesVersionsFit
                || !doesDigestsFit
            ) {
                throw new DeployError(
                    "invalid_request",
                    "projectId (or project) is needed; version and note are text; "
                    + "packageVersions and optional packageDigests map package aliases to strings.",
                );
            }

            const rawParameters: ReleaseParameters = {
                projectId: body.projectId as string | undefined,
                project: body.project as string | undefined,
                version: body.version as string | undefined,
                packageVersions: packageVersions as Record<string, string> | undefined,
                packageDigests: packageDigests as Record<string, string> | undefined,
                note: body.note as string | undefined,
            };
            // resolve any omitted manifest digests outside the SQLite transaction
            const resolvedParameters: ReleaseParameters = await this.deployServer.releaseService.resolveMissingDigests(
                actor,
                rawParameters,
            );
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const createdRelease: ReleaseResponse = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.createRelease(entityManager, actor, resolvedParameters),
            );

            response
                .status(201)
                .location(`/api/releases/${createdRelease.id}`)
                .json(createdRelease);
        }
        catch (error) {
            if (error instanceof DeployError) {
                ApiResource.refused(response, error);
            }
            else {
                throw error;
            }
        }
    }
}
