import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentFilter } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { OptionView, OriginView, TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import * as runViewsModule from "@quantgebra/yarddog-server/http/pages/RunViews.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import type { RunView, StepView } from "@quantgebra/yarddog-server/http/pages/RunViews.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// how many deployments the list shows
const LISTED_DEPLOYMENT_COUNT: number = 100;

// =====================================================================================================================
// a project or an environment of a deployment: the id it was recorded under, its name while the configuration still has
// it, and the id of the project when there is a page for it
type ReferenceView = {
    id: string;
    name: string | null;
    projectId: string | null;
};

// =====================================================================================================================
// the release a deployment deployed: its version label, and the version of each package it has
type ReleaseView = {
    version: string;
    packages: { alias: string; name: string; version: string }[];
};

// =====================================================================================================================
// one row of the list of deployments
type DeploymentRowView = {
    id: string;
    status: RunStatus;
    project: ReferenceView;
    version: string | null;
    environment: ReferenceView;
    stage: string;
    isOutOfOrder: boolean;
    requestedByName: string;
    requested: TimeView | null;
    took: string;
};

// =====================================================================================================================
// what the list of deployments is shown with: the choices of the filters and the rows
type DeploymentListModel = {
    statuses: OptionView[];
    projects: OptionView[];
    environments: OptionView[];
    deployments: DeploymentRowView[];
    limit: number;
};

// =====================================================================================================================
// what the page of one deployment is shown with
type DeploymentModel = {
    id: string;
    status: RunStatus;
    project: ReferenceView;
    release: ReleaseView | null;
    releaseId: string;
    environment: ReferenceView;
    stage: string;
    isOutOfOrder: boolean;
    configHash: string | null;
    isCurrentConfigUsed: boolean;
    environmentHash: string | null;
    origins: OriginView[];
    areOriginsRecorded: boolean;
    source: string;
    requestedByName: string;
    note: string | null;
    requested: TimeView | null;
    started: TimeView | null;
    ended: TimeView | null;
    took: string;
    errorMessage: string | null;
    processRunId: string;
    run: RunView | null;
    steps: StepView[];
};

// =====================================================================================================================
// a deployment as it was read for its page: with its run, the steps of the run, and its release
type DeploymentWithRun = {
    deployment: DeploymentRecord;
    run: ProcessRun | null;
    steps: StepRun[];
    release: ReleaseView | null;
};

// =====================================================================================================================
// the deployments under /deployments: the list of them, the latest first, which can be narrowed by status, project and
// environment, and the page of one, with the process run that carried it out and what its steps printed
export class DeploymentsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/deployments";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.list(request, response)));
        router.get("/:deploymentId", this.createRequestHandler((request, response) => this.show(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the most recent deployments that fit the filters in the query
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const projectId: string | undefined = this.queryText(request, "projectId");
        const environmentId: string | undefined = this.queryText(request, "environmentId");
        const status: RunStatus | undefined = this.queryStatus(request);
        const filter: DeploymentFilter = {
            projectId,
            environmentId,
            status,
            limit: LISTED_DEPLOYMENT_COUNT,
        };
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const rows: DeploymentRowView[] = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.rowsOf(entityManager, filter),
        );
        const model: DeploymentListModel = {
            statuses: pageFormatModule.optionsFor(
                ["queued", "running", "success", "failure"].map((value) => ({
                    value,
                    label: value,
                })),
                status,
            ),
            projects: pageFormatModule.optionsFor(
                this.deployServer.projects.all().map((project) => ({
                    value: project.id,
                    label: project.name,
                })),
                projectId,
            ),
            environments: pageFormatModule.optionsFor(
                this.deployServer.environments.all().map((environment) => ({
                    value: environment.id,
                    label: environment.name,
                })),
                environmentId,
            ),
            deployments: rows,
            limit: LISTED_DEPLOYMENT_COUNT,
        };

        this.send(
            response,
            "deployments",
            {
                title: "Deployments",
                section: "deployments",
                isLive: rows.some((item) => item.status === "queued" || item.status === "running"),
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the rows of the deployments that fit the filter, read in the transaction of the request
    private async rowsOf(entityManager: EntityManager, filter: DeploymentFilter): Promise<DeploymentRowView[]> {
        const result: DeploymentRowView[] = [];
        const deployments: DeploymentRecord[] = await DeploymentRecord.listRecent(entityManager, filter);
        const releases: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
            entityManager,
            deployments.map((deployment) => deployment.releaseId),
        );

        for (const deployment of deployments) {
            result.push({
                id: deployment.id,
                status: deployment.status,
                project: this.projectOf(deployment.projectId),
                version: releases.get(deployment.releaseId)?.version ?? null,
                environment: this.environmentOf(deployment.environmentId),
                stage: deployment.stage,
                isOutOfOrder: deployment.isOutOfOrder,
                requestedByName: deployment.requestedByName,
                requested: pageFormatModule.formatTime(deployment.requestedAt),
                took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
            });
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a project of a deployment: the name it has in the configuration now, when it has one
    private projectOf(projectId: string): ReferenceView {
        let name: string | null = null;
        let linkedId: string | null = null;

        if (this.deployServer.projects.has(projectId)) {
            const project: Project<Release> = this.deployServer.projects.get(projectId);

            name = project.name;
            linkedId = project.id;
        }

        return {
            id: projectId,
            name,
            projectId: linkedId,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an environment of a deployment: the name it has in the configuration now, when it has one
    private environmentOf(environmentId: string): ReferenceView {
        let name: string | null = null;

        if (this.deployServer.environments.hasById(environmentId)) {
            const environment: Environment = this.deployServer.environments.getById(environmentId);

            name = environment.name;
        }

        return {
            id: environmentId,
            name,
            projectId: null,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{deploymentId}: one deployment with its process run and steps, or the page for something not found
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const deploymentId: string = String(request.params.deploymentId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const foundDeployment: DeploymentWithRun | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.deploymentWithRunOf(entityManager, deploymentId),
        );

        if (foundDeployment === null) {
            this.notFound(response, "deployment");
        }
        else {
            const deployment: DeploymentRecord = foundDeployment.deployment;
            const run: ProcessRun | null = foundDeployment.run;
            let steps: StepView[] = [];
            let runView: RunView | null = null;

            if (run !== null) {
                runView = runViewsModule.describeRun(run);
                steps = await runViewsModule.describeSteps(run, foundDeployment.steps);
            }

            const model: DeploymentModel = {
                id: deployment.id,
                status: deployment.status,
                project: this.projectOf(deployment.projectId),
                release: foundDeployment.release,
                releaseId: deployment.releaseId,
                environment: this.environmentOf(deployment.environmentId),
                stage: deployment.stage,
                isOutOfOrder: deployment.isOutOfOrder,
                configHash: deployment.configHash === "" ? null : deployment.configHash,
                isCurrentConfigUsed: deployment.isCurrentConfigUsed,
                environmentHash: deployment.environmentHash === "" ? null : deployment.environmentHash,
                origins: pageFormatModule.originViews(deployment.configOrigins) ?? [],
                areOriginsRecorded: deployment.configOrigins !== null,
                source: deployment.source,
                requestedByName: deployment.requestedByName,
                note: deployment.note,
                requested: pageFormatModule.formatTime(deployment.requestedAt),
                started: pageFormatModule.formatTime(deployment.startedAt),
                ended: pageFormatModule.formatTime(deployment.endedAt),
                took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
                errorMessage: deployment.errorMessage,
                processRunId: deployment.processRunId,
                run: runView,
                steps,
            };

            this.send(
                response,
                "deployment",
                {
                    title: "Deployment",
                    section: "deployments",
                    isLive: deployment.status === "queued" || deployment.status === "running",
                },
                model,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deployment with its run, the steps of the run and its release, read in the transaction of the request; null
    // for an id that no deployment has
    private async deploymentWithRunOf(
        entityManager: EntityManager,
        deploymentId: string,
    ): Promise<DeploymentWithRun | null> {
        let result: DeploymentWithRun | null = null;
        const deployment: DeploymentRecord | null = await DeploymentRecord.findById(entityManager, deploymentId);

        if (deployment !== null) {
            const run: ProcessRun | null = await ProcessRun.findById(entityManager, deployment.processRunId);
            let steps: StepRun[] = [];

            if (run !== null) {
                steps = await StepRun.listByRun(entityManager, run.runId);
            }

            result = {
                deployment,
                run,
                steps,
                release: await this.releaseOf(entityManager, deployment),
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release a deployment deployed with its packages, null when it is not recorded
    private async releaseOf(entityManager: EntityManager, deployment: DeploymentRecord): Promise<ReleaseView | null> {
        let result: ReleaseView | null = null;
        const releaseRecord: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, deployment.releaseId);

        if (releaseRecord !== null) {
            result = {
                version: releaseRecord.version,
                packages: releaseRecord.packages.map((item) => ({
                    alias: item.alias,
                    name: item.packageName,
                    version: item.packageVersion,
                })),
            };
        }

        return result;
    }
}
