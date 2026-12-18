import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { ConfigOrigin } from "@quantgebra/yarddog-runtime/deploy/ConfigOrigin.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentFilter } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentParameters } from "@quantgebra/yarddog-runtime/deploy/DeploymentService.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// a project or an environment as a deployment shows it: the id it was recorded under, and the name it has now, null
// when the configuration no longer has it
type DeploymentReferenceResponse = {
    id: string;
    name: string | null;
};

// =====================================================================================================================
// a package of the release that a deployment deployed: the logical name the project gives it, its name, and the
// version the release has of it
type DeploymentReleasePackageResponse = {
    alias: string;
    name: string;
    version: string;
    digest?: string;
};

// =====================================================================================================================
// the release that a deployment deployed: its version label and the packages it has
type DeploymentReleaseResponse = {
    id: string;
    version: string;
    packages: DeploymentReleasePackageResponse[];
};

// =====================================================================================================================
// what the api says about one deployment: what was deployed where, who asked and when, how it ended, and the process
// run that carried it out
export type DeploymentResponse = {
    id: string;
    status: RunStatus;
    project: DeploymentReferenceResponse;
    environment: DeploymentReferenceResponse;
    stage: string;
    release: DeploymentReleaseResponse | null;
    source: string;
    requestedBy: DeploymentReferenceResponse;
    note: string | null;
    isOutOfOrder: boolean;
    config: {
        hash: string | null;
        areCurrentFiles: boolean;
        origins: ConfigOrigin[] | null;
    };
    environmentHash: string | null;
    requestedAt: string;
    startedAt: string;
    endedAt: string | null;
    errorMessage: string | null;
    processRunId: string;
};

// =====================================================================================================================
// the response to a request for the list of deployments, an object around the list so that more can be added beside it
export type DeploymentListResponse = {
    deployments: DeploymentResponse[];
};

// =====================================================================================================================
// the deployments under /api/deployments, which tell what was deployed: GET / lists the most recent ones, the latest
// first, and can be narrowed with the query parameters projectId, environmentId and status and limited with limit
// (1 to 200, 50 when left out); GET /{id} shows one, or answers 404 for an id that no deployment has
export class DeploymentsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/deployments";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.post("/", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.create(request, response).catch(next);
        });
        router.get("/", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.list(request, response).catch(next);
        });
        router.get(
            "/:deploymentId",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.show(request, response).catch(next);
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a deployment in the caller's transaction and describes it; the caller wakes the worker once committed
    public async requestDeployment(
        entityManager: EntityManager,
        parameters: DeploymentParameters,
    ): Promise<DeploymentResponse> {
        const deployment: DeploymentRecord = await this.deployServer.deploymentService.requestDeployment(
            entityManager,
            parameters,
        );
        const result: DeploymentResponse = await this.describeDeployment(entityManager, deployment);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists the recent deployments matching the filter in the caller's transaction
    public async listDeployments(
        entityManager: EntityManager,
        filter: DeploymentFilter,
    ): Promise<DeploymentListResponse> {
        const deployments: DeploymentRecord[] = await DeploymentRecord.listRecent(entityManager, filter);
        const releases: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
            entityManager,
            deployments.map((deployment) => deployment.releaseId),
        );
        const deploymentResponses: DeploymentResponse[] = deployments.map(
            (deployment) => this.describeDeploymentOf(deployment, releases.get(deployment.releaseId) ?? null),
        );

        return { deployments: deploymentResponses };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds one deployment in the caller's transaction; null when no deployment has that id
    public async findDeployment(
        entityManager: EntityManager,
        deploymentId: string,
    ): Promise<DeploymentResponse | null> {
        let result: DeploymentResponse | null = null;
        const deployment: DeploymentRecord | null = await DeploymentRecord.findById(entityManager, deploymentId);

        if (deployment !== null) {
            result = await this.describeDeployment(entityManager, deployment);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // POST /: deploys a release to an environment, for the person who is logged in. It answers 202 at once with the
    // deployment, which is waiting for its turn or going on, and the deployment goes on in the background: look at it
    // with GET /{id}. A refusal says which kind and why.
    private async create(request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const body: Record<string, unknown> = request.body ?? {};
        const hasEnvironmentId: boolean = typeof body.environmentId === "string";
        const hasEnvironmentRef: boolean = typeof body.environment === "string";
        const doesEnvironmentIdTypeFit: boolean = body.environmentId === undefined || hasEnvironmentId;
        const doesEnvironmentTypeFit: boolean = body.environment === undefined || hasEnvironmentRef;
        const doIdsFit: boolean = typeof body.releaseId === "string"
            && (hasEnvironmentId || hasEnvironmentRef)
            && doesEnvironmentIdTypeFit
            && doesEnvironmentTypeFit;
        const doesNoteFit: boolean = body.note === undefined || typeof body.note === "string";
        const isFlagUnset: boolean = body.isOutOfOrderAllowed === undefined;
        const doesFlagFit: boolean = isFlagUnset || typeof body.isOutOfOrderAllowed === "boolean";
        const isCurrentUnset: boolean = body.shouldUseCurrentConfig === undefined;
        const doesCurrentFit: boolean = isCurrentUnset || typeof body.shouldUseCurrentConfig === "boolean";

        try {
            if (actor === null) {
                throw new DeployError("forbidden", "Log in to deploy.");
            }

            if (!doIdsFit || !doesNoteFit || !doesFlagFit || !doesCurrentFit) {
                throw new DeployError(
                    "invalid_request",
                    "releaseId and environmentId (or environment) are needed; note is text; "
                    + "isOutOfOrderAllowed and shouldUseCurrentConfig are true or false.",
                );
            }

            const environmentReference: string = hasEnvironmentId
                ? String(body.environmentId)
                : String(body.environment);
            const parameters: DeploymentParameters = {
                releaseId: String(body.releaseId),
                environmentId: environmentReference,
                actor,
                source: "api",
                note: body.note as string | undefined,
                isOutOfOrderAllowed: body.isOutOfOrderAllowed as boolean | undefined,
                shouldUseCurrentConfig: body.shouldUseCurrentConfig as boolean | undefined,
            };

            // the deployment is asked for, and described, in one transaction; the worker carries it out once it
            // committed
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const deploymentResponse: DeploymentResponse = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.requestDeployment(entityManager, parameters),
            );

            this.deployServer.worker.wake();
            response
                .status(202)
                .location(`/api/deployments/${deploymentResponse.id}`)
                .json(deploymentResponse);
        }
        catch (error) {
            if (error instanceof DeployError) {
                ApiResource.refused(response, error);
            }
            else if (error instanceof Error && error.message.startsWith("Unknown environment id")) {
                ApiResource.refused(response, new DeployError("not_found", error.message));
            }
            else {
                throw error;
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a deployment that the api shows, with its release read in the caller's transaction
    private async describeDeployment(
        entityManager: EntityManager,
        deployment: DeploymentRecord,
    ): Promise<DeploymentResponse> {
        const releaseRecord: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, deployment.releaseId);
        const result: DeploymentResponse = this.describeDeploymentOf(deployment, releaseRecord);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a deployment that the api shows, with its release, null when it is not there
    private describeDeploymentOf(
        deployment: DeploymentRecord,
        releaseRecord: ReleaseRecord | null,
    ): DeploymentResponse {
        let releaseResponse: DeploymentReleaseResponse | null = null;

        if (releaseRecord !== null) {
            releaseResponse = {
                id: releaseRecord.id,
                version: releaseRecord.version,
                packages: releaseRecord.packages.map((item) => {
                    const pkg: DeploymentReleasePackageResponse = {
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

        return {
            id: deployment.id,
            status: deployment.status,
            project: {
                id: deployment.projectId,
                name: this.projectName(deployment.projectId),
            },
            environment: {
                id: deployment.environmentId,
                name: this.environmentName(deployment.environmentId),
            },
            stage: deployment.stage,
            release: releaseResponse,
            source: deployment.source,
            requestedBy: {
                id: deployment.requestedBy,
                name: deployment.requestedByName,
            },
            note: deployment.note,
            isOutOfOrder: deployment.isOutOfOrder,
            config: {
                hash: deployment.configHash === "" ? null : deployment.configHash,
                areCurrentFiles: deployment.isCurrentConfigUsed,
                origins: deployment.configOrigins,
            },
            environmentHash: deployment.environmentHash === "" ? null : deployment.environmentHash,
            requestedAt: deployment.requestedAt.toISOString(),
            startedAt: deployment.startedAt.toISOString(),
            endedAt: deployment.endedAt?.toISOString() ?? null,
            errorMessage: deployment.errorMessage,
            processRunId: deployment.processRunId,
        };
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
    // the name that the environment with the id has in the configuration now, null when there is none
    private environmentName(environmentId: string): string | null {
        let result: string | null = null;

        if (this.deployServer.environments.hasById(environmentId)) {
            result = this.deployServer.environments.getById(environmentId).name;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the most recent deployments that fit the query parameters
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const limit: number | null = ApiResource.limitOf(request);
        const status: RunStatus | undefined | null = ApiResource.statusOf(request);

        if (limit === null) {
            ApiResource.badRequest(response, "limit must be a whole number from 1 to 200");
        }
        else if (status === null) {
            ApiResource.badRequest(response, "status must be running, success or failure");
        }
        else {
            const filter: DeploymentFilter = {
                projectId: ApiResource.textOf(request, "projectId"),
                environmentId: ApiResource.textOf(request, "environmentId"),
                status,
                limit,
            };
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const body: DeploymentListResponse = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.listDeployments(entityManager, filter),
            );

            response.json(body);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{deploymentId}: one deployment, or 404 for an id that no deployment has
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const deploymentId: string = String(request.params.deploymentId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const body: DeploymentResponse | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.findDeployment(entityManager, deploymentId),
        );

        if (body === null) {
            ApiResource.notFound(response);
        }
        else {
            response.json(body);
        }
    }
}
