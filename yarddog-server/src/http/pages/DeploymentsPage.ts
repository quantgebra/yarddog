import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { DeploymentFilter } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { OptionView, OriginView, TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import * as paginationModule from "@quantgebra/yarddog-server/http/pages/Pagination.ts";
import type { PaginationInput, PaginationView, PaginationWindow } from "@quantgebra/yarddog-server/http/pages/Pagination.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import * as runViewsModule from "@quantgebra/yarddog-server/http/pages/RunViews.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import type { RunView, StepView } from "@quantgebra/yarddog-server/http/pages/RunViews.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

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
    query: string;
    pagination: PaginationView;
};

// =====================================================================================================================
// the rows and pagination of one deployment-list request
type DeploymentListData = {
    rows: DeploymentRowView[];
    pagination: PaginationView;
};

// =====================================================================================================================
// what the page of one deployment is shown with
type DeploymentModel = {
    id: string;
    status: RunStatus;
    statusTitle: string;
    stepCount: number;
    successfulStepCount: number;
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
    // GET /: one page of deployments that fit the filters and search text
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const projectId: string | undefined = this.queryText(request, "projectId");
        const environmentId: string | undefined = this.queryText(request, "environmentId");
        const status: RunStatus | undefined = this.queryStatus(request);
        const query: string = this.queryText(request, "q")?.trim() ?? "";
        const input: PaginationInput = paginationModule.paginationInputOf(
            this.queryText(request, "page"),
            this.queryText(request, "pageSize"),
        );
        const filter: DeploymentFilter = {
            projectId,
            environmentId,
            status,
            search: query === "" ? undefined : query,
            limit: input.pageSize,
        };
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const listData: DeploymentListData = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.listDataOf(entityManager, filter, input),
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
            deployments: listData.rows,
            query,
            pagination: listData.pagination,
        };

        this.send(
            response,
            "deployments",
            {
                title: "Deployments",
                section: "deployments",
                isLive: listData.rows.some((item) => item.status === "queued" || item.status === "running"),
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // counts and reads one page, including release versions in search, and retains every filter in the page links
    private async listDataOf(
        entityManager: EntityManager,
        filter: DeploymentFilter,
        input: PaginationInput,
    ): Promise<DeploymentListData> {
        if (filter.search !== undefined) {
            filter.releaseIds = await ReleaseRecord.listIdsMatchingVersion(entityManager, filter.search);
        }

        const totalCount: number = await DeploymentRecord.countRecent(entityManager, filter);
        const window: PaginationWindow = paginationModule.paginationWindowOf(input, totalCount);
        filter.limit = window.pageSize;
        filter.offset = window.offset;
        const rows: DeploymentRowView[] = await this.rowsOf(entityManager, filter);
        const filters: URLSearchParams = paginationModule.paginationParametersOf({
            projectId: filter.projectId,
            environmentId: filter.environmentId,
            status: filter.status,
            q: filter.search,
        });
        const pagination: PaginationView = paginationModule.paginationViewOf(window, "/deployments", filters);
        const result: DeploymentListData = {
            rows,
            pagination,
        };

        return result;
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
            const fallbackProjectName: string = deployment.projectName
                || (releases.get(deployment.releaseId)?.projectName ?? "");

            result.push({
                id: deployment.id,
                status: deployment.status,
                project: this.projectOf(deployment.projectId, fallbackProjectName),
                version: releases.get(deployment.releaseId)?.version ?? null,
                environment: this.environmentOf(deployment.environmentId, deployment.environmentName),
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
    // a project of a deployment: the name it has in configuration, broken definitions, or stored history
    private projectOf(projectId: string, storedName: string = ""): ReferenceView {
        const name: string | null = this.deployServer.projectNameOf(projectId, storedName);
        const linkedId: string | null = this.deployServer.projects.has(projectId) ? projectId : null;

        return {
            id: projectId,
            name,
            projectId: linkedId,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an environment of a deployment: the name it has in configuration, broken definitions, or stored history
    private environmentOf(environmentId: string, storedName: string = ""): ReferenceView {
        const name: string | null = this.deployServer.environmentNameOf(environmentId, storedName);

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

            let statusTitle: string = "Deployment queued";
            if (deployment.status === "running") {
                statusTitle = "Deployment in progress";
            }
            else if (deployment.status === "success") {
                statusTitle = "All steps completed successfully";
            }
            else if (deployment.status === "failure") {
                statusTitle = "Deployment failed";
            }

            const model: DeploymentModel = {
                id: deployment.id,
                status: deployment.status,
                statusTitle,
                stepCount: steps.length,
                successfulStepCount: steps.filter((step) => step.status === "success").length,
                project: this.projectOf(deployment.projectId, deployment.projectName),
                release: foundDeployment.release,
                releaseId: deployment.releaseId,
                environment: this.environmentOf(deployment.environmentId, deployment.environmentName),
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
