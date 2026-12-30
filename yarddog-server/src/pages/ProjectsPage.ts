import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import * as actorsModule from "../api/Actors.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import * as pageFormatModule from "../ui/PageFormat.js";
import type { TimeView } from "../ui/PageFormat.js";
import { PageResource } from "../ui/PageResource.js";
import type { EntityReadmeView } from "../ui/PageResource.js";
import type { PipelineStage } from "@quantgebra/yarddog-config/pipelines/Pipeline.ts";
import type { BrokenProject } from "@quantgebra/yarddog-config/projects/ProjectRegistry.ts";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import * as releaseProgressModule from "../ui/ReleaseProgress.js";
import type { ReleaseProgressView } from "../ui/ReleaseProgress.js";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// how many deployments the page of a project shows
const LISTED_DEPLOYMENT_COUNT: number = 10;

// =====================================================================================================================
// one row of the list of projects
type ProjectRowView = {
    id: string | null;
    name: string;
    isBroken: boolean;
    problem: string | null;
    packageDescriptions: string[];
    pipelineName: string | null;
    environmentNames: string[];
    origin: ConfigSource | null;
};

// =====================================================================================================================
// a stage of the pipeline of a project, with the environment the project has for it
type StageView = {
    name: string;
    environmentId: string;
    environmentName: string;
    isFirst: boolean;
    after: string;
    hasDeployment: boolean;
    deploymentId: string | null;
    releaseId: string | null;
    version: string | null;
    deployed: TimeView | null;
    isUpToDate: boolean;
    latestActivityId: string | null;
    latestActivityStatus: RunStatus | null;
    latestActivityVersion: string | null;
    latestActivityRequested: TimeView | null;
};

// =====================================================================================================================
// one package configured on a project
type ProjectPackageView = {
    alias: string;
    name: string;
    repositoryName: string;
    repositoryId: string;
    versionsPath: string;
    packageWebUrl: string | null;
};

// =====================================================================================================================
// one process configured on a project
type ProjectProcessView = {
    role: string;
    name: string;
    stepCount: number;
};

// =====================================================================================================================
// one release of a project, with its packages and how far it has moved through the project's pipeline
type ProjectReleaseView = {
    id: string;
    version: string;
    note: string | null;
    packagesSummary: string;
    created: TimeView | null;
    createdByName: string;
    progress: ReleaseProgressView;
    canDeployNext: boolean;
};

// =====================================================================================================================
// one of the latest deployments of a project
type ProjectDeploymentView = {
    id: string;
    status: RunStatus;
    version: string;
    environmentId: string | null;
    environmentName: string;
    requested: TimeView | null;
    took: string;
};

// =====================================================================================================================
// what the page of one project is shown with
type ProjectModel = {
    id: string;
    name: string;
    latestReleaseId: string | null;
    latestReleaseVersion: string | null;
    packages: ProjectPackageView[];
    packageCount: number;
    pipelineName: string;
    origin: ConfigSource | null;
    readme: EntityReadmeView | null;
    isReadmeSelected: boolean;
    processes: ProjectProcessView[];
    processCount: number;
    releases: ProjectReleaseView[];
    canMakeReleases: boolean;
    stages: StageView[];
    deployments: ProjectDeploymentView[];
};

// =====================================================================================================================
// the projects under /projects: the list of them, and the page of one with its processes, the stages of its pipeline
// and its latest deployments
export class ProjectsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/projects";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get("/:projectId", this.createRequestHandler((request, response) => this.show(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every project
    private list(_request: express.Request, response: express.Response): void {
        const rows: ProjectRowView[] = this.deployServer.projects.all().map((project) => ({
            id: project.id,
            name: project.name,
            isBroken: false,
            problem: null,
            packageDescriptions: [...project.packages.values()].map(
                (item) => `${item.name} (${item.packageRepository.name})`,
            ),
            pipelineName: project.pipeline.name,
            environmentNames: project.environments().map((environment) => environment.name),
            origin: this.originOf(project),
        }));

        for (const brokenProject of this.deployServer.liveConfiguration.broken.projects) {
            rows.push(this.brokenRowOf(brokenProject));
        }

        this.send(
            response,
            "projects",
            {
                title: "Projects",
                section: "projects",
                isLive: false,
            },
            { projects: rows },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a disabled row for a project whose configuration or dependency failed validation
    private brokenRowOf(brokenProject: BrokenProject): ProjectRowView {
        return {
            id: brokenProject.id,
            name: brokenProject.name,
            isBroken: true,
            problem: brokenProject.problem,
            packageDescriptions: brokenProject.packageDescriptions,
            pipelineName: brokenProject.pipelineName,
            environmentNames: brokenProject.stages.map((item) => item.environmentName),
            origin: this.deployServer.originOf(brokenProject.file),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where the file that defines a project is
    private originOf(project: Project<Release>): ConfigSource | null {
        return this.deployServer.originOf(this.deployServer.projects.sources.fileOf(project.id));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{projectId}: one project, or the page for something not found
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const projectId: string = String(request.params.projectId);

        if (this.deployServer.projects.has(projectId)) {
            const project: Project<Release> = this.deployServer.projects.get(projectId);
            const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
            const canMake: boolean = actor?.can("deploy", AuthorizationTarget.fromProject(project)) === true;
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const isReadmeSelected: boolean = this.isReadmeTabSelected(request, project.readme !== null);
            const model: ProjectModel = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.projectModelOf(
                    entityManager,
                    project,
                    canMake,
                    isReadmeSelected,
                ),
            );
            const hasLiveDeployment: boolean = model.deployments.some(
                (item) => item.status === "queued" || item.status === "running",
            );
            const hasLiveRelease: boolean = model.releases.some((item) => item.progress.hasActive);

            this.send(
                response,
                "project",
                {
                    title: project.name,
                    section: "board",
                    isLive: hasLiveDeployment || hasLiveRelease,
                },
                model,
            );
        }
        else {
            this.notFound(response, "project");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the page of the project shows, read in the transaction of the request
    private async projectModelOf(
        entityManager: EntityManager,
        project: Project<Release>,
        canMake: boolean,
        isReadmeSelected: boolean,
    ): Promise<ProjectModel> {
        const deployments: DeploymentRecord[] = await DeploymentRecord.listRecent(
            entityManager,
            {
                projectId: project.id,
                environmentId: undefined,
                status: undefined,
                limit: LISTED_DEPLOYMENT_COUNT,
            },
        );
        const releases: ReleaseRecord[] =
            await ReleaseRecord.listRecent(entityManager, project.id, LISTED_DEPLOYMENT_COUNT);
        const releaseIds: string[] = releases.map((item) => item.id);
        const latestAttempts: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
            entityManager,
            [project.id],
        );
        const latestSuccesses: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
            entityManager,
            [project.id],
            "success",
        );
        const stageReleaseIds: string[] = [...latestAttempts, ...latestSuccesses]
            .map((deployment) => deployment.releaseId);
        const releasesById: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
            entityManager,
            [...deployments.map((deployment) => deployment.releaseId), ...stageReleaseIds],
        );
        const releaseDeployments: DeploymentRecord[] =
            await DeploymentRecord.listByReleases(entityManager, releaseIds);
        const deploymentsByRelease: Map<string, DeploymentRecord[]> =
            releaseProgressModule.groupDeploymentsByRelease(releaseDeployments);
        const packages: ProjectPackageView[] = [...project.packages.entries()].map(([alias, item]) => ({
            alias,
            name: item.name,
            repositoryName: item.packageRepository.name,
            repositoryId: item.packageRepository.id,
            versionsPath: `/package-repositories/${item.packageRepository.id}/packages/`
                + encodeURIComponent(item.name),
            packageWebUrl: item.packageRepository.packageWebUrl(item.name),
        }));
        const processes: ProjectProcessView[] = [...project.processes.entries()].map(([role, process]) => ({
            role,
            name: process.name,
            stepCount: process.steps.length,
        }));
        const releaseViews: ProjectReleaseView[] = releases.map((item) => {
            const progress: ReleaseProgressView = releaseProgressModule.describeReleaseProgress(
                project,
                item.id,
                deploymentsByRelease.get(item.id) ?? [],
            );
            const packagesSummary: string = item.packages
                .map((pkg) => `${pkg.packageName} ${pkg.packageVersion}`)
                .join(", ");

            return {
                id: item.id,
                version: item.version,
                note: item.note,
                packagesSummary,
                created: pageFormatModule.formatTime(item.createdAt),
                createdByName: item.createdByName,
                progress,
                canDeployNext: canMake && progress.hasNext,
            };
        });
        const latestRelease: ReleaseRecord | null = releases[0] ?? null;
        const result: ProjectModel = {
            id: project.id,
            name: project.name,
            latestReleaseId: latestRelease?.id ?? null,
            latestReleaseVersion: latestRelease?.version ?? null,
            packages,
            packageCount: packages.length,
            pipelineName: project.pipeline.name,
            origin: this.originOf(project),
            readme: this.readmeViewOf(project.readme),
            isReadmeSelected,
            releases: releaseViews,
            canMakeReleases: canMake,
            processes,
            processCount: processes.length,
            stages: this.stageViewsOf(
                project,
                latestRelease,
                latestAttempts,
                latestSuccesses,
                releasesById,
            ),
            deployments: [],
        };

        for (const deployment of deployments) {
            const releaseRecord: ReleaseRecord | null = releasesById.get(deployment.releaseId) ?? null;

            result.deployments.push(this.describeDeployment(deployment, releaseRecord));
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // combines pipeline configuration with the last success and latest request of each environment
    private stageViewsOf(
        project: Project<Release>,
        latestRelease: ReleaseRecord | null,
        latestAttempts: DeploymentRecord[],
        latestSuccesses: DeploymentRecord[],
        releasesById: Map<string, ReleaseRecord>,
    ): StageView[] {
        const latestByEnvironment: Map<string, DeploymentRecord> = new Map(
            latestAttempts.map((deployment) => [deployment.environmentId, deployment]),
        );
        const successfulByEnvironment: Map<string, DeploymentRecord> = new Map(
            latestSuccesses.map((deployment) => [deployment.environmentId, deployment]),
        );
        const result: StageView[] = project.pipeline.stages.map((stage: PipelineStage) => {
            const environment: Environment = project.environmentOf(stage.name);
            const latestAttempt: DeploymentRecord | undefined = latestByEnvironment.get(environment.id);
            const successfulDeployment: DeploymentRecord | undefined = successfulByEnvironment.get(environment.id);
            let successfulRelease: ReleaseRecord | undefined = undefined;

            if (successfulDeployment !== undefined) {
                successfulRelease = releasesById.get(successfulDeployment.releaseId);
            }

            const isUpToDate: boolean = successfulDeployment !== undefined
                && latestRelease !== null
                && successfulDeployment.releaseId === latestRelease.id;
            let latestActivityVersion: string | null = null;

            if (latestAttempt !== undefined) {
                latestActivityVersion = releasesById.get(latestAttempt.releaseId)?.version ?? null;
            }

            return {
                name: stage.name,
                environmentId: environment.id,
                environmentName: environment.name,
                isFirst: stage.after.length === 0,
                after: stage.after.join(", "),
                hasDeployment: successfulDeployment !== undefined,
                deploymentId: successfulDeployment?.id ?? null,
                releaseId: successfulRelease?.id ?? null,
                version: successfulRelease?.version ?? null,
                deployed: pageFormatModule.formatTime(
                    successfulDeployment?.endedAt ?? successfulDeployment?.requestedAt ?? null,
                ),
                isUpToDate,
                latestActivityId: latestAttempt?.id ?? null,
                latestActivityStatus: latestAttempt?.status ?? null,
                latestActivityVersion,
                latestActivityRequested: pageFormatModule.formatTime(latestAttempt?.requestedAt ?? null),
            };
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // one of the latest deployments of a project as the page shows it, with its release, null when it is not recorded
    private describeDeployment(
        deployment: DeploymentRecord,
        releaseRecord: ReleaseRecord | null,
    ): ProjectDeploymentView {
        let version: string = deployment.id;
        let environmentId: string | null = null;
        const environmentName: string = this.deployServer.environmentNameOf(
            deployment.environmentId,
            deployment.environmentName,
        ) ?? deployment.environmentId;

        if (this.deployServer.environments.hasById(deployment.environmentId)) {
            environmentId = deployment.environmentId;
        }

        if (releaseRecord !== null) {
            version = releaseRecord.version;
        }

        return {
            id: deployment.id,
            status: deployment.status,
            version,
            environmentId,
            environmentName,
            requested: pageFormatModule.formatTime(deployment.requestedAt),
            took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
        };
    }
}
