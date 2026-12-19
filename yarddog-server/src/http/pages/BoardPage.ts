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
// one tile in the 4-part system readiness strip shown to administrators at the top of the board
type BoardReadinessTileView = {
    title: string;
    badgeLabel: string;
    badgeClass: string;
    itemClass: string;
    detail: string;
    href: string;
};

// =====================================================================================================================
// one stage cell in a project's promotion row on the release board
type BoardStageView = {
    stage: string;
    environmentId: string | null;
    environmentName: string;
    hasDeployment: boolean;
    deploymentId: string | null;
    status: RunStatus | null;
    version: string | null;
    requested: TimeView | null;
    took: string;
    isBroken: boolean;
    canPromote: boolean;
    promoteReleaseId: string | null;
    promoteVersion: string | null;
    shouldShowArrow: boolean;
};

// =====================================================================================================================
// one project row on the release board: its pipeline, latest release, and each environment stage
type BoardProjectView = {
    id: string | null;
    name: string;
    pipelineName: string | null;
    packagesSummary: string;
    latestReleaseId: string | null;
    latestReleaseVersion: string | null;
    isBroken: boolean;
    problem: string | null;
    canMakeReleases: boolean;
    stages: BoardStageView[];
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
    sshAlertCount: number;
    hasSshAlerts: boolean;
    shouldShowReadiness: boolean;
    readinessTiles: BoardReadinessTileView[];
    projects: BoardProjectView[];
    recentDeployments: BoardRecentDeploymentView[];
};

// =====================================================================================================================
// what the board shows of the database: each project with its releases, the most recent deployments, and readiness
type BoardActivity = {
    projects: BoardProjectView[];
    recentDeployments: BoardRecentDeploymentView[];
    failedConfigRepoCount: number;
    unmappedOidcGroupCount: number;
    isLive: boolean;
};

// =====================================================================================================================
// the release board under /board: an at-a-glance project-by-stage promotion matrix showing which release is currently
// deployed to each environment, plus quick summary metrics, administrator readiness status, and recent activity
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
        let readinessTiles: BoardReadinessTileView[] = [];

        if (isAdministrator) {
            readinessTiles = this.buildReadinessTiles(
                configRepoCount,
                activity.failedConfigRepoCount,
                missingCredentialCount,
                sshAlertCount,
                activity.unmappedOidcGroupCount,
            );
        }
        const model: BoardModel = {
            deploymentCount: recentViews.length,
            projectCount: projectViews.length,
            targetCount: this.deployServer.automationServer.targets.all().length
                + this.deployServer.liveConfiguration.broken.targets.length,
            packageRepoCount: this.deployServer.packageRepositories.all().length
                + this.deployServer.liveConfiguration.broken.packageRepositories.length,
            configRepoCount,
            sshAlertCount,
            hasSshAlerts: sshAlertCount > 0,
            shouldShowReadiness: isAdministrator,
            readinessTiles,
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
            );

            projectViews.push(builtProject.view);

            if (builtProject.isLive) {
                isLive = true;
            }
        }

        for (const brokenProject of brokenProjects) {
            const latestRelease: ReleaseRecord | null = brokenProject.id === null
                ? null
                : (latestReleases.get(brokenProject.id) ?? null);
            const builtBroken: { view: BoardProjectView; isLive: boolean } = this.describeBrokenProject(
                brokenProject,
                latestRelease,
                latestByStage,
                deployedReleases,
            );

            projectViews.push(builtBroken.view);

            if (builtBroken.isLive) {
                isLive = true;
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
                unmappedOidcGroupCount = seenGroups.filter((group) => group.mappedTo.length === 0).length;
            }
        }

        const result: BoardActivity = {
            projects: projectViews,
            recentDeployments: recentViews,
            failedConfigRepoCount,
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
    ): { view: BoardProjectView; isLive: boolean } {
        const isLinear: boolean = project.pipeline.stages.every((stage: PipelineStage) => stage.after.length <= 1);
        const stages: BoardStageView[] = [];
        let isLive: boolean = false;

        for (let index: number = 0; index < project.pipeline.stages.length; index++) {
            const stage: PipelineStage | undefined = project.pipeline.stages[index];

            if (stage === undefined) {
                continue;
            }

            const environment: Environment = project.environmentOf(stage.name);
            const stageKey: string = `${project.id}::${environment.id}`;
            const latestDeployment: DeploymentRecord | null = latestByStage.get(stageKey) ?? null;
            let version: string | null = null;

            if (latestDeployment !== null) {
                version = deployedReleases.get(latestDeployment.releaseId)?.version ?? null;

                if (latestDeployment.status === "queued" || latestDeployment.status === "running") {
                    isLive = true;
                }
            }

            const hasLatestRelease: boolean = latestRelease !== null;
            const isDifferentVersion: boolean = latestDeployment === null || version !== latestRelease?.version;
            const canPromote: boolean = hasLatestRelease && isDifferentVersion;

            let requestedTime: TimeView | null = null;
            let tookText: string = "";

            if (latestDeployment !== null) {
                requestedTime = pageFormatModule.formatTime(latestDeployment.requestedAt);
                tookText = pageFormatModule.formatDuration(latestDeployment.startedAt, latestDeployment.endedAt);
            }

            stages.push({
                stage: stage.name,
                environmentId: environment.id,
                environmentName: environment.name,
                hasDeployment: latestDeployment !== null,
                deploymentId: latestDeployment === null ? null : latestDeployment.id,
                status: latestDeployment === null ? null : latestDeployment.status,
                version,
                requested: requestedTime,
                took: tookText,
                isBroken: false,
                canPromote,
                promoteReleaseId: latestRelease === null ? null : latestRelease.id,
                promoteVersion: latestRelease === null ? null : latestRelease.version,
                shouldShowArrow: isLinear && index < project.pipeline.stages.length - 1,
            });
        }

        const packagesSummary: string = [...project.packages.values()]
            .map((item) => `${item.name} (${item.packageRepository.name})`)
            .join(", ");
        const canMakeReleases: boolean = actor !== null && actor.can("deploy", AuthorizationTarget.fromProject(project));

        return {
            view: {
                id: project.id,
                name: project.name,
                pipelineName: project.pipeline.name,
                packagesSummary,
                latestReleaseId: latestRelease === null ? null : latestRelease.id,
                latestReleaseVersion: latestRelease === null ? null : latestRelease.version,
                isBroken: false,
                problem: null,
                canMakeReleases,
                stages,
            },
            isLive,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds a disabled release-board card for a project whose configuration or dependency failed validation
    private describeBrokenProject(
        brokenProject: BrokenProject,
        latestRelease: ReleaseRecord | null,
        latestByStage: Map<string, DeploymentRecord>,
        deployedReleases: Map<string, ReleaseRecord>,
    ): { view: BoardProjectView; isLive: boolean } {
        const stages: BoardStageView[] = [];
        let isLive: boolean = false;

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

            stages.push({
                stage: stageItem.stage,
                environmentId,
                environmentName: stageItem.environmentName,
                hasDeployment: latestDeployment !== null,
                deploymentId: latestDeployment === null ? null : latestDeployment.id,
                status: latestDeployment === null ? null : latestDeployment.status,
                version,
                requested: requestedTime,
                took: tookText,
                isBroken: true,
                canPromote: false,
                promoteReleaseId: null,
                promoteVersion: null,
                shouldShowArrow: index < brokenProject.stages.length - 1,
            });
        }

        const packagesSummary: string = brokenProject.packageDescriptions.join(", ");

        return {
            view: {
                id: brokenProject.id,
                name: brokenProject.name,
                pipelineName: brokenProject.pipelineName,
                packagesSummary,
                latestReleaseId: latestRelease === null ? null : latestRelease.id,
                latestReleaseVersion: latestRelease === null ? null : latestRelease.version,
                isBroken: true,
                problem: brokenProject.problem,
                canMakeReleases: false,
                stages,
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
    // builds the 4-part system readiness strip tiles for administrators
    private buildReadinessTiles(
        configRepoCount: number,
        failedConfigRepoCount: number,
        missingCredentialCount: number,
        sshAlertCount: number,
        unmappedOidcGroupCount: number,
    ): BoardReadinessTileView[] {
        const hasConfigProblems: boolean = this.deployServer.liveConfiguration.problems.length > 0
            || failedConfigRepoCount > 0;
        let configTile: BoardReadinessTileView;

        if (hasConfigProblems) {
            configTile = {
                title: "Config sync",
                badgeLabel: "error",
                badgeClass: "failure",
                itemClass: " has-error",
                detail: "Configuration validation or sync failed — inspect Config repositories",
                href: "/config",
            };
        }
        else if (configRepoCount === 0) {
            configTile = {
                title: "Config sync",
                badgeLabel: "setup",
                badgeClass: "running",
                itemClass: " needs-action",
                detail: "No config repositories configured yet",
                href: "/config",
            };
        }
        else {
            configTile = {
                title: "Config sync",
                badgeLabel: "healthy",
                badgeClass: "success",
                itemClass: "",
                detail: `${configRepoCount} repository(ies) loaded cleanly`,
                href: "/config",
            };
        }

        let credentialsTile: BoardReadinessTileView;

        if (missingCredentialCount > 0) {
            credentialsTile = {
                title: "Credentials",
                badgeLabel: `${missingCredentialCount} missing`,
                badgeClass: "running",
                itemClass: " needs-action",
                detail: `${missingCredentialCount} referenced login or secret value(s) need to be added`,
                href: "/admin/credentials",
            };
        }
        else {
            credentialsTile = {
                title: "Credentials",
                badgeLabel: "ready",
                badgeClass: "success",
                itemClass: "",
                detail: "All referenced package and target secrets present",
                href: "/admin/credentials",
            };
        }

        let sshTile: BoardReadinessTileView;

        if (sshAlertCount > 0) {
            sshTile = {
                title: "SSH & host trust",
                badgeLabel: `${sshAlertCount} action`,
                badgeClass: "running",
                itemClass: " needs-action",
                detail: `${sshAlertCount} SSH target(s) need a key or known_hosts trust`,
                href: "/admin/ssh",
            };
        }
        else {
            sshTile = {
                title: "SSH & host trust",
                badgeLabel: "trusted",
                badgeClass: "success",
                itemClass: "",
                detail: "All configured SSH targets have keys and trusted hosts",
                href: "/admin/ssh",
            };
        }

        const hasAuth: boolean = this.deployServer.authService !== null;
        let oidcTile: BoardReadinessTileView;

        if (!hasAuth) {
            oidcTile = {
                title: "SSO & roles",
                badgeLabel: "open",
                badgeClass: "tag",
                itemClass: "",
                detail: "Authentication disabled on this server",
                href: "/board",
            };
        }
        else if (unmappedOidcGroupCount > 0) {
            oidcTile = {
                title: "SSO & roles",
                badgeLabel: `${unmappedOidcGroupCount} unmapped`,
                badgeClass: "running",
                itemClass: " needs-action",
                detail: `${unmappedOidcGroupCount} observed OIDC group(s) not mapped to a role yet`,
                href: "/admin/roles#group-inbox",
            };
        }
        else {
            oidcTile = {
                title: "SSO & roles",
                badgeLabel: "ready",
                badgeClass: "success",
                itemClass: "",
                detail: "All observed OIDC groups mapped",
                href: "/admin/roles",
            };
        }

        const result: BoardReadinessTileView[] = [
            configTile,
            credentialsTile,
            sshTile,
            oidcTile,
        ];

        return result;
    }
}
