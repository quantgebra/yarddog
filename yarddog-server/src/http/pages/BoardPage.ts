import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import type { ProviderGroupView } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { CredentialService, CredentialsView } from "@quantgebra/yarddog-server/credentials/CredentialService.ts";
import * as actorsModule from "@quantgebra/yarddog-server/http/auth/Actors.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { Package } from "@quantgebra/yarddog-config/deploy/config/Package.ts";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { PipelineStage } from "@quantgebra/yarddog-config/deploy/config/Pipeline.ts";
import type { BrokenProject } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import type { SshService, SshTargetRow } from "@quantgebra/yarddog-server/ssh/SshService.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// how many recent deployments appear in the activity table beneath the release matrix
const RECENT_DEPLOYMENT_COUNT: number = 6;

// =====================================================================================================================
// triage filter bucket of a project row on the release board
type BoardFilterCategory = "attention" | "needs-deploy" | "up-to-date";

// =====================================================================================================================
// left-border visual tone of a project row on the release board
type BoardVisualTone = "failure" | "running" | "outdated" | "up-to-date";

// =====================================================================================================================
// one inline pill in the single-line system readiness strip shown to administrators
type BoardReadinessPillView = {
    label: string;
    pillClass: string;
    href: string;
    title: string;
    priority: number;
};

// =====================================================================================================================
// one configured package summary shown under a project's title on the release board
type BoardPackageView = {
    packageName: string;
    repositoryName: string | null;
    externalUrl: string | null;
    isLast: boolean;
};

// =====================================================================================================================
// one stage cell in a project's row on the release board
type BoardStageView = {
    stage: string;
    environmentId: string | null;
    environmentName: string;
    hasDeployment: boolean;
    deploymentId: string | null;
    deployedReleaseId: string | null;
    status: RunStatus | null;
    singleStageBadgeClass: string;
    singleStageBadgeLabel: string;
    multiStageBadgeClass: string;
    multiStageBadgeLabel: string;
    version: string | null;
    deployedExternalUrl: string | null;
    requested: TimeView | null;
    took: string;
    isBroken: boolean;
    isUpToDate: boolean;
    canDeployLatest: boolean;
    deployActionVerb: string;
    promoteReleaseId: string | null;
    promoteVersion: string | null;
    latestAge: string | null;
    latestExternalUrl: string | null;
    shouldShowRedeployPrimary: boolean;
    shouldShowRedeployInMenu: boolean;
    miniStageClass: string;
    shouldShowArrow: boolean;
};

// =====================================================================================================================
// one project row on the release board: its pipeline, packages, latest release, and environment stage(s)
type BoardProjectView = {
    id: string | null;
    menuKey: string;
    name: string;
    pipelineName: string | null;
    packages: BoardPackageView[];
    latestReleaseId: string | null;
    latestReleaseVersion: string | null;
    latestReleaseAge: string | null;
    latestExternalUrl: string | null;
    isBroken: boolean;
    problem: string | null;
    canMakeReleases: boolean;
    shouldShowMakeReleasePrimary: boolean;
    hasMoreMenu: boolean;
    isSingleStage: boolean;
    singleStage: BoardStageView | null;
    isMultiStage: boolean;
    stages: BoardStageView[];
    filterCategory: BoardFilterCategory;
    visualTone: BoardVisualTone;
    attentionOrder: number;
    sortPriority: number;
    searchIndex: string;
};

// =====================================================================================================================
// one recent deployment row beneath the release matrix
type BoardRecentDeploymentView = {
    id: string;
    status: RunStatus;
    projectName: string;
    projectId: string | null;
    version: string | null;
    environmentName: string;
    stage: string;
    requested: TimeView | null;
    requestedByName: string;
    took: string;
};

// =====================================================================================================================
// what the release board page is shown with
type BoardModel = {
    deploymentCount: number;
    projectCount: number;
    targetCount: number;
    packageRepoCount: number;
    configRepoCount: number;
    needsDeployCount: number;
    hasNeedsDeploy: boolean;
    attentionCount: number;
    hasAttention: boolean;
    upToDateCount: number;
    shouldShowReadiness: boolean;
    readinessPills: BoardReadinessPillView[];
    hasProjects: boolean;
    projects: BoardProjectView[];
    recentDeployments: BoardRecentDeploymentView[];
};

// =====================================================================================================================
// what the board shows of the database: each project with its releases, the most recent deployments, and readiness
type BoardActivity = {
    projects: BoardProjectView[];
    recentDeployments: BoardRecentDeploymentView[];
    failedConfigRepoCount: number;
    mappedOidcGroupCount: number;
    unmappedOidcGroupCount: number;
    isLive: boolean;
};

// =====================================================================================================================
// the release board under /board: a compact at-a-glance project-by-stage rollout matrix showing deployed versions,
// pending releases, triage filters, administrator readiness pills, and recent deployment activity
export class BoardPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the page is mounted
    public readonly path: string = "/board";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.show(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the release matrix across all projects and environments
    private async show(_request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const activity: BoardActivity = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.activityOf(entityManager, actor),
        );
        const projectViews: BoardProjectView[] = activity.projects;
        const recentViews: BoardRecentDeploymentView[] = activity.recentDeployments;
        const isLive: boolean = activity.isLive;

        const sshAlertCount: number = await this.countSshAlerts(actor);
        const missingCredentialCount: number = await this.countMissingCredentials(isAdministrator);
        const configRepoCount: number = this.deployServer.repositories.all().length;
        let readinessPills: BoardReadinessPillView[] = [];

        if (isAdministrator) {
            readinessPills = this.buildReadinessPills(
                configRepoCount,
                activity.failedConfigRepoCount,
                missingCredentialCount,
                sshAlertCount,
                activity.mappedOidcGroupCount,
                activity.unmappedOidcGroupCount,
            );
        }

        const needsDeployCount: number = projectViews.filter((item) => item.filterCategory === "needs-deploy").length;
        const attentionCount: number = projectViews.filter((item) => item.filterCategory === "attention").length;
        const upToDateCount: number = projectViews.filter((item) => item.filterCategory === "up-to-date").length;

        const model: BoardModel = {
            deploymentCount: recentViews.length,
            projectCount: projectViews.length,
            targetCount: this.deployServer.automationServer.targets.all().length
                + this.deployServer.liveConfiguration.broken.targets.length,
            packageRepoCount: this.deployServer.packageRepositories.all().length
                + this.deployServer.liveConfiguration.broken.packageRepositories.length,
            configRepoCount,
            needsDeployCount,
            hasNeedsDeploy: needsDeployCount > 0,
            attentionCount,
            hasAttention: attentionCount > 0,
            upToDateCount,
            shouldShowReadiness: isAdministrator,
            readinessPills,
            hasProjects: projectViews.length > 0,
            projects: projectViews,
            recentDeployments: recentViews,
        };

        this.send(
            response,
            "board",
            {
                title: "Release board",
                section: "board",
                isLive,
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects with their releases in each environment, and the most recent deployments, read in the transaction
    // of the request
    private async activityOf(entityManager: EntityManager, actor: Actor | null): Promise<BoardActivity> {
        const now: Date = new Date();
        const projects: Project<Release>[] = this.deployServer.projects.all();
        const brokenProjects: BrokenProject[] = this.deployServer.liveConfiguration.broken.projects;
        const brokenProjectIds: string[] = brokenProjects
            .map((item) => item.id)
            .filter((item): item is string => item !== null);
        const projectIds: string[] = [
            ...projects.map((project) => project.id),
            ...brokenProjectIds,
        ];
        const latestReleases: Map<string, ReleaseRecord> = await ReleaseRecord.listLatestByProjects(
            entityManager,
            projectIds,
        );
        const latestDeployments: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
            entityManager,
            projectIds,
        );
        const recentDeploymentRecords: DeploymentRecord[] = await DeploymentRecord.listRecent(
            entityManager,
            {
                projectId: undefined,
                environmentId: undefined,
                status: undefined,
                limit: RECENT_DEPLOYMENT_COUNT,
            },
        );
        const deployedReleases: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
            entityManager,
            [...latestDeployments, ...recentDeploymentRecords].map((deployment) => deployment.releaseId),
        );
        const latestByStage: Map<string, DeploymentRecord> = new Map(
            latestDeployments.map((deployment) => [`${deployment.projectId}::${deployment.environmentId}`, deployment]),
        );
        const projectViews: BoardProjectView[] = [];
        let isLive: boolean = false;

        for (const project of projects) {
            const builtProject: { view: BoardProjectView; isLive: boolean } = this.describeProject(
                project,
                actor,
                latestReleases.get(project.id) ?? null,
                latestByStage,
                deployedReleases,
                now,
            );

            projectViews.push(builtProject.view);

            if (builtProject.isLive) {
                isLive = true;
            }
        }

        for (const brokenProject of brokenProjects) {
            let latestRelease: ReleaseRecord | null = null;

            if (brokenProject.id !== null) {
                latestRelease = latestReleases.get(brokenProject.id) ?? null;
            }

            const builtBroken: { view: BoardProjectView; isLive: boolean } = this.describeBrokenProject(
                brokenProject,
                latestRelease,
                latestByStage,
                deployedReleases,
                now,
            );

            projectViews.push(builtBroken.view);

            if (builtBroken.isLive) {
                isLive = true;
            }
        }

        projectViews.sort((left, right) => {
            let comparison: number = left.sortPriority - right.sortPriority;

            if (comparison === 0) {
                comparison = left.name.localeCompare(right.name);
            }

            return comparison;
        });

        for (let index: number = 0; index < projectViews.length; index++) {
            const item: BoardProjectView | undefined = projectViews[index];

            if (item !== undefined) {
                item.attentionOrder = index + 1;
            }
        }

        const recentViews: BoardRecentDeploymentView[] = [];

        for (const deployment of recentDeploymentRecords) {
            const releaseForDeployment: ReleaseRecord | undefined = deployedReleases.get(deployment.releaseId);
            const fallbackProjectName: string = deployment.projectName || (releaseForDeployment?.projectName ?? "");
            const projectName: string = this.deployServer.projectNameOf(deployment.projectId, fallbackProjectName)
                ?? deployment.projectId;
            const projectId: string | null = this.deployServer.projects.has(deployment.projectId)
                ? deployment.projectId
                : null;
            const environmentName: string = this.deployServer.environmentNameOf(
                deployment.environmentId,
                deployment.environmentName,
            ) ?? deployment.environmentId;

            if (deployment.status === "queued" || deployment.status === "running") {
                isLive = true;
            }

            recentViews.push({
                id: deployment.id,
                status: deployment.status,
                projectName,
                projectId,
                version: releaseForDeployment?.version ?? null,
                environmentName,
                stage: deployment.stage,
                requested: pageFormatModule.formatTime(deployment.requestedAt),
                requestedByName: deployment.requestedByName,
                took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
            });
        }

        let failedConfigRepoCount: number = 0;
        let mappedOidcGroupCount: number = 0;
        let unmappedOidcGroupCount: number = 0;
        const isAdministrator: boolean = actor !== null && actor.can("admin");

        if (isAdministrator) {
            const configRecords: ConfigRepositoryRecord[] = await this.deployServer.configRepositoryService.list(
                entityManager,
            );
            failedConfigRepoCount = configRecords.filter((record) => record.syncState === "failed").length;

            if (this.deployServer.roleService !== null) {
                const seenGroups: ProviderGroupView[] = await this.deployServer.roleService.listProviderGroups(
                    entityManager,
                );
                mappedOidcGroupCount = seenGroups.filter((group) => group.mappedTo.length > 0).length;
                unmappedOidcGroupCount = seenGroups.filter((group) => group.mappedTo.length === 0).length;
            }
        }

        const result: BoardActivity = {
            projects: projectViews,
            recentDeployments: recentViews,
            failedConfigRepoCount,
            mappedOidcGroupCount,
            unmappedOidcGroupCount,
            isLive,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds one project's row for the release board, from its latest release, the latest deployment to each
    // environment by project and environment, and the releases that those deployments deployed, by id
    private describeProject(
        project: Project<Release>,
        actor: Actor | null,
        latestRelease: ReleaseRecord | null,
        latestByStage: Map<string, DeploymentRecord>,
        deployedReleases: Map<string, ReleaseRecord>,
        now: Date,
    ): { view: BoardProjectView; isLive: boolean } {
        const isLinear: boolean = project.pipeline.stages.every((stage: PipelineStage) => stage.after.length <= 1);
        const stages: BoardStageView[] = [];
        let isLive: boolean = false;
        const latestReleaseAge: string | null = latestRelease === null
            ? null
            : formatRelativeAge(latestRelease.createdAt, now);
        const latestExternalUrl: string | null = singlePackageVersionWebUrl(project, latestRelease);

        for (let index: number = 0; index < project.pipeline.stages.length; index++) {
            const stage: PipelineStage | undefined = project.pipeline.stages[index];

            if (stage === undefined) {
                continue;
            }

            const environment: Environment = project.environmentOf(stage.name);
            const canDeployToStage: boolean = actor !== null
                && actor.can("deploy", AuthorizationTarget.fromEnvironment(environment));
            const stageKey: string = `${project.id}::${environment.id}`;
            const latestDeployment: DeploymentRecord | null = latestByStage.get(stageKey) ?? null;
            let deployedRelease: ReleaseRecord | null = null;
            let version: string | null = null;

            if (latestDeployment !== null) {
                deployedRelease = deployedReleases.get(latestDeployment.releaseId) ?? null;
                version = deployedRelease?.version ?? null;

                if (latestDeployment.status === "queued" || latestDeployment.status === "running") {
                    isLive = true;
                }
            }

            const hasDeployment: boolean = latestDeployment !== null;
            const status: RunStatus | null = latestDeployment === null ? null : latestDeployment.status;
            const hasLatestRelease: boolean = latestRelease !== null;
            const isUpToDate: boolean = hasDeployment
                && status === "success"
                && hasLatestRelease
                && version === latestRelease?.version;
            const isDifferentVersion: boolean = !hasDeployment || version !== latestRelease?.version;
            const canDeployLatest: boolean = canDeployToStage && hasLatestRelease && isDifferentVersion;
            const deployedReleaseId: string | null = latestDeployment === null ? null : latestDeployment.releaseId;
            const canRedeployCurrent: boolean = canDeployToStage && deployedReleaseId !== null;
            const deployActionVerb: string = stage.after.length === 0 ? "Deploy" : "Promote";
            const badges: StageBadges = describeStageBadges(status, isUpToDate, hasLatestRelease && isDifferentVersion);
            const deployedExternalUrl: string | null = singlePackageVersionWebUrl(project, deployedRelease);

            let requestedTime: TimeView | null = null;
            let tookText: string = "";

            if (latestDeployment !== null) {
                requestedTime = pageFormatModule.formatTime(latestDeployment.requestedAt);
                tookText = pageFormatModule.formatDuration(latestDeployment.startedAt, latestDeployment.endedAt);
            }

            let miniStageClass: string = "";
            if (status === "failure") {
                miniStageClass = " has-failure";
            }
            else if (canDeployLatest) {
                miniStageClass = " needs-promote";
            }

            stages.push({
                stage: stage.name,
                environmentId: environment.id,
                environmentName: environment.name,
                hasDeployment,
                deploymentId: latestDeployment === null ? null : latestDeployment.id,
                deployedReleaseId,
                status,
                singleStageBadgeClass: badges.singleClass,
                singleStageBadgeLabel: badges.singleLabel,
                multiStageBadgeClass: badges.multiClass,
                multiStageBadgeLabel: badges.multiLabel,
                version,
                deployedExternalUrl,
                requested: requestedTime,
                took: tookText,
                isBroken: false,
                isUpToDate,
                canDeployLatest,
                deployActionVerb,
                promoteReleaseId: latestRelease === null ? null : latestRelease.id,
                promoteVersion: latestRelease === null ? null : latestRelease.version,
                latestAge: latestReleaseAge,
                latestExternalUrl,
                shouldShowRedeployPrimary: !canDeployLatest && canRedeployCurrent,
                shouldShowRedeployInMenu: canDeployLatest && canRedeployCurrent,
                miniStageClass,
                shouldShowArrow: isLinear && index < project.pipeline.stages.length - 1,
            });
        }

        const packageEntries: Package[] = [...project.packages.values()];
        const packages: BoardPackageView[] = packageEntries.map((item, idx) => ({
            packageName: item.name,
            repositoryName: item.packageRepository.name,
            externalUrl: item.packageRepository.packageWebUrl(item.name),
            isLast: idx === packageEntries.length - 1,
        }));
        const canMakeReleases: boolean = actor !== null && actor.can("deploy", AuthorizationTarget.fromProject(project));
        const classification: ProjectClassification = classifyProject(false, latestRelease !== null, stages);
        const isSingleStage: boolean = stages.length === 1;
        const singleStage: BoardStageView | null = isSingleStage ? (stages[0] ?? null) : null;
        const searchTerms: string[] = [
            project.name,
            project.pipeline.name,
            ...packages.map((pkg) => `${pkg.packageName} ${pkg.repositoryName ?? ""}`),
            latestRelease?.version ?? "",
            ...stages.map((st) => `${st.stage} ${st.environmentName} ${st.version ?? ""} ${st.singleStageBadgeLabel}`),
            classification.filterCategory,
        ];

        return {
            view: {
                id: project.id,
                menuKey: `board-more-${project.id}`,
                name: project.name,
                pipelineName: project.pipeline.name,
                packages,
                latestReleaseId: latestRelease === null ? null : latestRelease.id,
                latestReleaseVersion: latestRelease === null ? null : latestRelease.version,
                latestReleaseAge,
                latestExternalUrl,
                isBroken: false,
                problem: null,
                canMakeReleases,
                shouldShowMakeReleasePrimary: latestRelease === null && canMakeReleases,
                hasMoreMenu: true,
                isSingleStage,
                singleStage,
                isMultiStage: stages.length > 1,
                stages,
                filterCategory: classification.filterCategory,
                visualTone: classification.visualTone,
                attentionOrder: 0,
                sortPriority: classification.sortPriority,
                searchIndex: searchTerms.join(" ").toLowerCase(),
            },
            isLive,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a disabled release-board row for a project whose configuration or dependency failed validation
    private describeBrokenProject(
        brokenProject: BrokenProject,
        latestRelease: ReleaseRecord | null,
        latestByStage: Map<string, DeploymentRecord>,
        deployedReleases: Map<string, ReleaseRecord>,
        now: Date,
    ): { view: BoardProjectView; isLive: boolean } {
        const stages: BoardStageView[] = [];
        let isLive: boolean = false;
        const latestReleaseAge: string | null = latestRelease === null
            ? null
            : formatRelativeAge(latestRelease.createdAt, now);

        for (let index: number = 0; index < brokenProject.stages.length; index++) {
            const stageItem: BrokenProject["stages"][number] | undefined = brokenProject.stages[index];

            if (stageItem === undefined) {
                continue;
            }

            const environmentId: string | null = this.findEnvironmentIdByName(stageItem.environmentName);
            let latestDeployment: DeploymentRecord | null = null;

            if (brokenProject.id !== null && environmentId !== null) {
                latestDeployment = latestByStage.get(`${brokenProject.id}::${environmentId}`) ?? null;
            }

            let version: string | null = null;
            let requestedTime: TimeView | null = null;
            let tookText: string = "";

            if (latestDeployment !== null) {
                version = deployedReleases.get(latestDeployment.releaseId)?.version ?? null;
                requestedTime = pageFormatModule.formatTime(latestDeployment.requestedAt);
                tookText = pageFormatModule.formatDuration(latestDeployment.startedAt, latestDeployment.endedAt);

                if (latestDeployment.status === "queued" || latestDeployment.status === "running") {
                    isLive = true;
                }
            }

            const status: RunStatus | null = latestDeployment === null ? null : latestDeployment.status;
            const badges: StageBadges = describeStageBadges(status, false, false);

            stages.push({
                stage: stageItem.stage,
                environmentId: null,
                environmentName: stageItem.environmentName,
                hasDeployment: latestDeployment !== null,
                deploymentId: latestDeployment === null ? null : latestDeployment.id,
                deployedReleaseId: null,
                status,
                singleStageBadgeClass: badges.singleClass,
                singleStageBadgeLabel: badges.singleLabel,
                multiStageBadgeClass: badges.multiClass,
                multiStageBadgeLabel: badges.multiLabel,
                version,
                deployedExternalUrl: null,
                requested: requestedTime,
                took: tookText,
                isBroken: true,
                isUpToDate: false,
                canDeployLatest: false,
                deployActionVerb: "Deploy",
                promoteReleaseId: null,
                promoteVersion: null,
                latestAge: latestReleaseAge,
                latestExternalUrl: null,
                shouldShowRedeployPrimary: false,
                shouldShowRedeployInMenu: false,
                miniStageClass: "",
                shouldShowArrow: index < brokenProject.stages.length - 1,
            });
        }

        const packages: BoardPackageView[] = brokenProject.packageDescriptions.map((desc, idx) => ({
            packageName: desc,
            repositoryName: null,
            externalUrl: null,
            isLast: idx === brokenProject.packageDescriptions.length - 1,
        }));
        const isSingleStage: boolean = stages.length === 1;
        const singleStage: BoardStageView | null = isSingleStage ? (stages[0] ?? null) : null;
        const searchTerms: string[] = [
            brokenProject.name,
            brokenProject.pipelineName ?? "",
            ...brokenProject.packageDescriptions,
            latestRelease?.version ?? "",
            ...stages.map((st) => `${st.stage} ${st.environmentName} ${st.version ?? ""}`),
            "config error",
        ];

        return {
            view: {
                id: null,
                menuKey: `board-broken-${brokenProject.name}`,
                name: brokenProject.name,
                pipelineName: brokenProject.pipelineName,
                packages,
                latestReleaseId: latestRelease === null ? null : latestRelease.id,
                latestReleaseVersion: latestRelease === null ? null : latestRelease.version,
                latestReleaseAge,
                latestExternalUrl: null,
                isBroken: true,
                problem: brokenProject.problem,
                canMakeReleases: false,
                shouldShowMakeReleasePrimary: false,
                hasMoreMenu: false,
                isSingleStage,
                singleStage,
                isMultiStage: stages.length > 1,
                stages,
                filterCategory: "attention",
                visualTone: "failure",
                attentionOrder: 0,
                sortPriority: 0,
                searchIndex: searchTerms.join(" ").toLowerCase(),
            },
            isLive,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds an environment's UUID by name across loaded and broken environment definitions
    private findEnvironmentIdByName(environmentName: string): string | null {
        let result: string | null = null;

        if (this.deployServer.environments.hasByName(environmentName)) {
            result = this.deployServer.environments.getByName(environmentName).id;
        }
        else {
            const brokenMatch: BrokenEnvironment | undefined = this.deployServer.liveConfiguration.broken.environments
                .find((item) => item.name === environmentName);

            if (brokenMatch !== undefined) {
                result = brokenMatch.id;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // how many ssh targets need an administrator to make a key or trust a host; zero for non-administrators
    private async countSshAlerts(actor: Actor | null): Promise<number> {
        let result: number = 0;
        const sshService: SshService | null = this.deployServer.sshService;

        if (actor !== null && actor.can("admin") && sshService !== null) {
            const rows: SshTargetRow[] = await sshService.targetRows();

            for (const row of rows) {
                const isUntrusted: boolean = row.host !== null && row.host.state !== "trusted";
                const isAttentionNeeded: boolean = row.isCredentialMissing || isUntrusted || row.problem !== null;

                if (isAttentionNeeded) {
                    result++;
                }
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // counts missing or wrong-kind credentials needed by configured package repositories or environment secrets
    private async countMissingCredentials(isAdministrator: boolean): Promise<number> {
        let result: number = 0;
        const credentialService: CredentialService | null = this.deployServer.credentialService;

        if (isAdministrator && credentialService !== null) {
            const view: CredentialsView = await credentialService.view();
            result = view.needs.filter((need) => !need.isPresent || need.isWrongKind).length;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the single-line system readiness pills for administrators, ordering alerts ahead of healthy checks
    private buildReadinessPills(
        configRepoCount: number,
        failedConfigRepoCount: number,
        missingCredentialCount: number,
        sshAlertCount: number,
        mappedOidcGroupCount: number,
        unmappedOidcGroupCount: number,
    ): BoardReadinessPillView[] {
        const hasConfigProblems: boolean = this.deployServer.liveConfiguration.problems.length > 0
            || failedConfigRepoCount > 0;
        let configPill: BoardReadinessPillView;

        if (hasConfigProblems) {
            configPill = {
                label: "Config sync · error →",
                pillClass: " has-error",
                href: "/config",
                title: "Configuration validation or sync failed — inspect Config repositories",
                priority: 0,
            };
        }
        else if (configRepoCount === 0) {
            configPill = {
                label: "Config sync · setup →",
                pillClass: " action-needed",
                href: "/config",
                title: "No config repositories configured yet",
                priority: 1,
            };
        }
        else {
            configPill = {
                label: `Config sync · ${configRepoCount} healthy`,
                pillClass: "",
                href: "/config",
                title: `${configRepoCount} config repository(ies) loaded cleanly`,
                priority: 2,
            };
        }

        let credentialsPill: BoardReadinessPillView;

        if (missingCredentialCount > 0) {
            credentialsPill = {
                label: `Credentials · ${missingCredentialCount} missing →`,
                pillClass: " action-needed",
                href: "/admin/credentials",
                title: `${missingCredentialCount} referenced login or secret value(s) need to be added`,
                priority: 1,
            };
        }
        else {
            credentialsPill = {
                label: "Credentials · ready",
                pillClass: "",
                href: "/admin/credentials",
                title: "All referenced package and target secrets present",
                priority: 2,
            };
        }

        let sshPill: BoardReadinessPillView;

        if (sshAlertCount > 0) {
            sshPill = {
                label: `SSH & host trust · ${sshAlertCount} target(s) need trust →`,
                pillClass: " action-needed",
                href: "/admin/ssh",
                title: `${sshAlertCount} SSH target(s) need a key or known_hosts trust`,
                priority: 1,
            };
        }
        else {
            sshPill = {
                label: "SSH & host trust · trusted",
                pillClass: "",
                href: "/admin/ssh",
                title: "All configured SSH targets have keys and trusted hosts",
                priority: 2,
            };
        }

        const hasAuth: boolean = this.deployServer.authService !== null;
        let oidcPill: BoardReadinessPillView;

        if (!hasAuth) {
            oidcPill = {
                label: "SSO & roles · open",
                pillClass: "",
                href: "/board",
                title: "Authentication disabled on this server",
                priority: 2,
            };
        }
        else if (mappedOidcGroupCount === 0 && unmappedOidcGroupCount > 0) {
            oidcPill = {
                label: `SSO & roles · ${unmappedOidcGroupCount} unmapped →`,
                pillClass: " action-needed",
                href: "/admin/roles#group-inbox",
                title: `${unmappedOidcGroupCount} observed OIDC group(s) and no role mappings configured yet`,
                priority: 1,
            };
        }
        else if (mappedOidcGroupCount > 0) {
            let title: string = `${mappedOidcGroupCount} OIDC group(s) mapped to roles`;

            if (unmappedOidcGroupCount > 0) {
                title = `${mappedOidcGroupCount} OIDC group(s) mapped (${unmappedOidcGroupCount} other observed IdP group(s) unmapped)`;
            }

            oidcPill = {
                label: "SSO & roles · mapped",
                pillClass: "",
                href: "/admin/roles",
                title,
                priority: 2,
            };
        }
        else {
            oidcPill = {
                label: "SSO & roles · ready",
                pillClass: "",
                href: "/admin/roles",
                title: "Role mappings ready",
                priority: 2,
            };
        }

        const result: BoardReadinessPillView[] = [
            configPill,
            credentialsPill,
            sshPill,
            oidcPill,
        ].sort((left, right) => left.priority - right.priority);

        return result;
    }
}

// =====================================================================================================================
// badge classes and labels for single-stage and multi-stage views of an environment slot
type StageBadges = {
    singleClass: string;
    singleLabel: string;
    multiClass: string;
    multiLabel: string;
};

// =====================================================================================================================
// rollout classification and default sort priority of a project row
type ProjectClassification = {
    filterCategory: BoardFilterCategory;
    visualTone: BoardVisualTone;
    sortPriority: number;
};

// =====================================================================================================================
// determines the badge class and text for a stage slot in single-stage vs multi-stage layouts
function describeStageBadges(
    status: RunStatus | null,
    isUpToDate: boolean,
    isBehindLatest: boolean,
): StageBadges {
    let result: StageBadges;

    if (status === null) {
        result = {
            singleClass: "queued",
            singleLabel: "empty",
            multiClass: "queued",
            multiLabel: "empty",
        };
    }
    else if (status === "success" && isUpToDate) {
        result = {
            singleClass: "success",
            singleLabel: "up to date",
            multiClass: "success",
            multiLabel: "up to date",
        };
    }
    else if (status === "success" && isBehindLatest) {
        result = {
            singleClass: "success",
            singleLabel: "deployed",
            multiClass: "running",
            multiLabel: "behind latest",
        };
    }
    else if (status === "success") {
        result = {
            singleClass: "success",
            singleLabel: "deployed",
            multiClass: "success",
            multiLabel: "deployed",
        };
    }
    else {
        result = {
            singleClass: status,
            singleLabel: status,
            multiClass: status,
            multiLabel: status,
        };
    }

    return result;
}

// =====================================================================================================================
// classifies a project into its triage filter tab, visual accent color, and default attention-first sort priority
function classifyProject(
    isBroken: boolean,
    hasLatestRelease: boolean,
    stages: readonly BoardStageView[],
): ProjectClassification {
    const hasFailure: boolean = isBroken || stages.some((stage) => stage.status === "failure");
    const hasActiveRun: boolean = stages.some((stage) => stage.status === "running" || stage.status === "queued");
    const isAllUpToDate: boolean = hasLatestRelease
        && stages.length > 0
        && stages.every((stage) => stage.isUpToDate);
    let result: ProjectClassification;

    if (hasFailure) {
        result = {
            filterCategory: "attention",
            visualTone: "failure",
            sortPriority: 0,
        };
    }
    else if (hasActiveRun) {
        result = {
            filterCategory: "attention",
            visualTone: "running",
            sortPriority: 0,
        };
    }
    else if (!isAllUpToDate) {
        result = {
            filterCategory: "needs-deploy",
            visualTone: "outdated",
            sortPriority: 1,
        };
    }
    else {
        result = {
            filterCategory: "up-to-date",
            visualTone: "up-to-date",
            sortPriority: 2,
        };
    }

    return result;
}

// =====================================================================================================================
// external package version URL when a project deploys a single package and the release records its version
function singlePackageVersionWebUrl(
    project: Project<Release>,
    releaseRecord: ReleaseRecord | null,
): string | null {
    let result: string | null = null;

    if (releaseRecord !== null && project.packages.size === 1) {
        const firstEntry: [string, Package] | undefined = [...project.packages.entries()][0];

        if (firstEntry !== undefined) {
            const alias: string = firstEntry[0];
            const pkg: Package = firstEntry[1];
            const pkgVersion: string | undefined = releaseRecord.packageVersionOf(alias);

            if (pkgVersion !== undefined) {
                result = pkg.packageRepository.packageVersionWebUrl(pkg.name, pkgVersion);
            }
        }
    }

    return result;
}

// =====================================================================================================================
// concise relative age such as "just now", "18m ago", "4h ago", or "3d ago"
function formatRelativeAge(time: Date, now: Date): string {
    const elapsedSeconds: number = Math.max(0, Math.floor((now.getTime() - time.getTime()) / 1000));
    let result: string;

    if (elapsedSeconds < 60) {
        result = "just now";
    }
    else if (elapsedSeconds < 3600) {
        result = `${Math.floor(elapsedSeconds / 60)}m ago`;
    }
    else if (elapsedSeconds < 86400) {
        result = `${Math.floor(elapsedSeconds / 3600)}h ago`;
    }
    else {
        result = `${Math.floor(elapsedSeconds / 86400)}d ago`;
    }

    return result;
}
