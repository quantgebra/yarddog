import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { ConfigRepositoryRecord } from "@quantgebra/workdog-runtime/records/config-repository-record.js";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import type { ProviderGroupView } from "@quantgebra/barnowl-rbac/RoleService.js";
import type { CredentialService, CredentialsView } from "../credentials/CredentialService.js";
import * as actorsModule from "../api/Actors.js";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/environments/EnvironmentReader.ts";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import * as pageFormatModule from "../ui/PageFormat.js";
import type { TimeView } from "../ui/PageFormat.js";
import { PageResource } from "../ui/PageResource.js";
import type { BrokenProject } from "@quantgebra/yarddog-config/projects/ProjectRegistry.ts";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import * as workerInstallModule from "@quantgebra/workdog-http/ui/worker-install.js";
import type { SshService, SshTargetRow } from "../ssh/SshService.js";
import type { WorkerFleetSnapshot } from "../workers/WorkerTokenService.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// triage filter bucket of a project row on the release board
type BoardFilterCategory = "attention" | "needs-deploy" | "up-to-date";

// =====================================================================================================================
// left-border visual tone of a project row on the release board
type BoardVisualTone = "failure" | "running" | "outdated" | "up-to-date";

// =====================================================================================================================
// deployment status indicator shown on the left border of a project's latest release on the release board
type BoardLatestReleaseStatus = "new" | "running" | "failure" | "success";

// =====================================================================================================================
// visual border state and accessible description of a project's latest release
type LatestReleaseStatusPresentation = {
    status: BoardLatestReleaseStatus;
    statusLabel: string;
};

// =====================================================================================================================
// one inline pill in the system readiness strip shown to administrators when something needs attention
type BoardReadinessPillView = {
    label: string;
    pillClass: string;
    href: string;
    title: string;
    priority: number;
};

// =====================================================================================================================
// the last release that reached an environment successfully
type BoardStageView = {
    stage: string;
    environmentName: string;
    hasDeployment: boolean;
    deploymentId: string | null;
    releaseId: string | null;
    version: string | null;
    deployed: TimeView | null;
    isUpToDate: boolean;
};

// =====================================================================================================================
// the newest deployment request of a project, whichever environment it targets
type BoardLatestActivityView = {
    deploymentId: string;
    releaseId: string;
    status: RunStatus;
    statusLabel: string;
    statusNote: string | null;
    version: string | null;
    environmentName: string;
    stage: string;
    requested: TimeView | null;
    requestedByName: string;
};

// =====================================================================================================================
// one project row: its identity, newest release, successful deployment by environment, and latest request
type BoardProjectView = {
    id: string | null;
    name: string;
    pipelineName: string | null;
    packageDescriptions: string[];
    latestReleaseId: string | null;
    latestReleaseVersion: string | null;
    latestReleaseAge: string | null;
    latestReleaseStatus: BoardLatestReleaseStatus | null;
    latestReleaseStatusLabel: string | null;
    stages: BoardStageView[];
    latestActivity: BoardLatestActivityView | null;
    isBroken: boolean;
    problem: string | null;
    canMakeReleases: boolean;
    filterCategory: BoardFilterCategory;
    visualTone: BoardVisualTone;
    attentionOrder: number;
    sortPriority: number;
    searchIndex: string;
};

// =====================================================================================================================
// what the release board page is shown with
type BoardModel = {
    canMakeReleases: boolean;
    projectCount: number;
    needsDeployCount: number;
    hasNeedsDeploy: boolean;
    attentionCount: number;
    hasAttention: boolean;
    upToDateCount: number;
    shouldShowReadiness: boolean;
    readinessPills: BoardReadinessPillView[];
    hasProjects: boolean;
    projects: BoardProjectView[];
};

// =====================================================================================================================
// what the board reads from the database and configuration
type BoardActivity = {
    projects: BoardProjectView[];
    failedConfigRepoCount: number;
    mappedOidcGroupCount: number;
    unmappedOidcGroupCount: number;
    isLive: boolean;
};

// =====================================================================================================================
// a project row and whether any of its deployment requests are active
type BoardProjectResult = {
    view: BoardProjectView;
    isLive: boolean;
};

// =====================================================================================================================
// rollout classification and default sort priority of a project row
type ProjectClassification = {
    filterCategory: BoardFilterCategory;
    visualTone: BoardVisualTone;
    sortPriority: number;
};

// =====================================================================================================================
// the release board under /board: every project with its newest release, last successful deployment to each
// environment, and latest deployment request. Deployment actions live on the project and release pages.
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
    // GET /: the release state of every project
    private async show(_request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const isAdministrator: boolean = actor !== null && actor.can("admin");
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const activity: BoardActivity = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.activityOf(entityManager, actor),
        );
        const projectViews: BoardProjectView[] = activity.projects;
        const sshAlertCount: number = await this.countSshAlerts(actor);
        const missingCredentialCount: number = await this.countMissingCredentials(isAdministrator);
        const configRepoCount: number = this.deployServer.repositories.all().length;
        let readinessPills: BoardReadinessPillView[] = [];

        if (isAdministrator) {
            const workerFleet: WorkerFleetSnapshot = this.deployServer.workerTokenService.listWorkerFleet(
                this.deployServer.workerHub,
            );
            const mismatchedWorkerCount: number = workerFleet.workers.filter(
                (member) => member.isOnline
                    && workerInstallModule.isWorkerVersionMismatched(
                        member.hostInfo?.workerVersion,
                        workerInstallModule.WORKDOG_HTTP_VERSION,
                    ),
            ).length;
            readinessPills = this.buildReadinessPills(
                configRepoCount,
                activity.failedConfigRepoCount,
                missingCredentialCount,
                sshAlertCount,
                mismatchedWorkerCount,
                activity.mappedOidcGroupCount,
                activity.unmappedOidcGroupCount,
            );
        }

        const needsDeployCount: number = projectViews.filter((item) => item.filterCategory === "needs-deploy").length;
        const attentionCount: number = projectViews.filter((item) => item.filterCategory === "attention").length;
        const upToDateCount: number = projectViews.filter((item) => item.filterCategory === "up-to-date").length;
        const hasReadinessAlerts: boolean = readinessPills.some((pill) => pill.priority < 2);
        const model: BoardModel = {
            canMakeReleases: projectViews.some((project) => project.canMakeReleases),
            projectCount: projectViews.length,
            needsDeployCount,
            hasNeedsDeploy: needsDeployCount > 0,
            attentionCount,
            hasAttention: attentionCount > 0,
            upToDateCount,
            shouldShowReadiness: hasReadinessAlerts,
            readinessPills,
            hasProjects: projectViews.length > 0,
            projects: projectViews,
        };

        this.send(
            response,
            "board",
            {
                title: "Release board",
                section: "board",
                isLive: activity.isLive,
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects, their newest releases, latest attempts, and latest successful deployments, read in one transaction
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
        const latestReleaseIds: string[] = [...latestReleases.values()].map((release) => release.id);
        const latestReleaseDeployments: DeploymentRecord[] = await DeploymentRecord.listByReleases(
            entityManager,
            latestReleaseIds,
        );
        const deploymentsByLatestRelease: Map<string, DeploymentRecord[]> = groupDeploymentsByRelease(
            latestReleaseDeployments,
        );
        const latestDeployments: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
            entityManager,
            projectIds,
        );
        const successfulDeployments: DeploymentRecord[] = await DeploymentRecord.listLatestByProjects(
            entityManager,
            projectIds,
            "success",
        );
        const deploymentReleaseIds: string[] = [...latestDeployments, ...successfulDeployments]
            .map((deployment) => deployment.releaseId);
        const deployedReleases: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
            entityManager,
            deploymentReleaseIds,
        );
        const latestByStage: Map<string, DeploymentRecord> = new Map(
            latestDeployments.map((deployment) => [`${deployment.projectId}::${deployment.environmentId}`, deployment]),
        );
        const successfulByStage: Map<string, DeploymentRecord> = new Map(
            successfulDeployments.map((deployment) => [
                `${deployment.projectId}::${deployment.environmentId}`,
                deployment,
            ]),
        );
        const projectViews: BoardProjectView[] = [];
        let isLive: boolean = false;

        for (const project of projects) {
            const latestRelease: ReleaseRecord | null = latestReleases.get(project.id) ?? null;
            const latestReleaseAttempts: DeploymentRecord[] = latestRelease === null
                ? []
                : (deploymentsByLatestRelease.get(latestRelease.id) ?? []);
            const builtProject: BoardProjectResult = this.describeProject(
                project,
                actor,
                latestRelease,
                latestReleaseAttempts,
                latestByStage,
                successfulByStage,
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

            const latestReleaseAttempts: DeploymentRecord[] = latestRelease === null
                ? []
                : (deploymentsByLatestRelease.get(latestRelease.id) ?? []);
            const builtBroken: BoardProjectResult = this.describeBrokenProject(
                brokenProject,
                latestRelease,
                latestReleaseAttempts,
                latestByStage,
                successfulByStage,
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
            failedConfigRepoCount,
            mappedOidcGroupCount,
            unmappedOidcGroupCount,
            isLive,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds one configured project's release and deployment summary
    private describeProject(
        project: Project<Release>,
        actor: Actor | null,
        latestRelease: ReleaseRecord | null,
        latestReleaseAttempts: readonly DeploymentRecord[],
        latestByStage: Map<string, DeploymentRecord>,
        successfulByStage: Map<string, DeploymentRecord>,
        deployedReleases: Map<string, ReleaseRecord>,
        now: Date,
    ): BoardProjectResult {
        const stages: BoardStageView[] = [];
        const attempts: DeploymentRecord[] = [];
        let latestReleaseAge: string | null = null;
        let latestReleasePresentation: LatestReleaseStatusPresentation | null = null;

        if (latestRelease !== null) {
            latestReleaseAge = formatRelativeAge(latestRelease.createdAt, now);
            latestReleasePresentation = describeLatestReleaseStatus(latestReleaseAttempts);
        }

        for (const stage of project.pipeline.stages) {
            const environment: Environment = project.environmentOf(stage.name);
            const stageKey: string = `${project.id}::${environment.id}`;
            const latestDeployment: DeploymentRecord | null = latestByStage.get(stageKey) ?? null;
            const successfulDeployment: DeploymentRecord | null = successfulByStage.get(stageKey) ?? null;

            if (latestDeployment !== null) {
                attempts.push(latestDeployment);
            }

            stages.push(this.describeStage(
                stage.name,
                environment.name,
                latestRelease,
                successfulDeployment,
                deployedReleases,
            ));
        }

        const packageDescriptions: string[] = [...project.packages.values()].map((item) => item.name);
        const canMakeReleases: boolean = actor !== null
            && actor.can("deploy", AuthorizationTarget.fromProject(project));
        const latestActivity: BoardLatestActivityView | null = this.latestActivityOf(attempts, deployedReleases);
        const classification: ProjectClassification = classifyProject(
            false,
            latestRelease !== null,
            stages,
            attempts,
        );
        const searchTerms: string[] = [
            project.name,
            project.pipeline.name,
            ...packageDescriptions,
            latestRelease?.version ?? "",
            ...stages.map((stage) => `${stage.stage} ${stage.environmentName} ${stage.version ?? ""}`),
            latestActivity?.status ?? "",
            classification.filterCategory,
        ];
        const hasActiveDeployment: boolean = attempts.some(
            (deployment) => deployment.status === "queued" || deployment.status === "running",
        );
        const view: BoardProjectView = {
            id: project.id,
            name: project.name,
            pipelineName: project.pipeline.name,
            packageDescriptions,
            latestReleaseId: latestRelease?.id ?? null,
            latestReleaseVersion: latestRelease?.version ?? null,
            latestReleaseAge,
            latestReleaseStatus: latestReleasePresentation?.status ?? null,
            latestReleaseStatusLabel: latestReleasePresentation?.statusLabel ?? null,
            stages,
            latestActivity,
            isBroken: false,
            problem: null,
            canMakeReleases,
            filterCategory: classification.filterCategory,
            visualTone: classification.visualTone,
            attentionOrder: 0,
            sortPriority: classification.sortPriority,
            searchIndex: searchTerms.join(" ").toLowerCase(),
        };
        const result: BoardProjectResult = {
            view,
            isLive: hasActiveDeployment,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds one broken project's summary from the environment ids that can still be recognized
    private describeBrokenProject(
        brokenProject: BrokenProject,
        latestRelease: ReleaseRecord | null,
        latestReleaseAttempts: readonly DeploymentRecord[],
        latestByStage: Map<string, DeploymentRecord>,
        successfulByStage: Map<string, DeploymentRecord>,
        deployedReleases: Map<string, ReleaseRecord>,
        now: Date,
    ): BoardProjectResult {
        const stages: BoardStageView[] = [];
        const attempts: DeploymentRecord[] = [];
        let latestReleaseAge: string | null = null;
        let latestReleasePresentation: LatestReleaseStatusPresentation | null = null;

        if (latestRelease !== null) {
            latestReleaseAge = formatRelativeAge(latestRelease.createdAt, now);
            latestReleasePresentation = describeLatestReleaseStatus(latestReleaseAttempts);
        }

        for (const stageItem of brokenProject.stages) {
            const environmentId: string | null = this.findEnvironmentIdByName(stageItem.environmentName);
            let latestDeployment: DeploymentRecord | null = null;
            let successfulDeployment: DeploymentRecord | null = null;

            if (brokenProject.id !== null && environmentId !== null) {
                const stageKey: string = `${brokenProject.id}::${environmentId}`;
                latestDeployment = latestByStage.get(stageKey) ?? null;
                successfulDeployment = successfulByStage.get(stageKey) ?? null;
            }

            if (latestDeployment !== null) {
                attempts.push(latestDeployment);
            }

            stages.push(this.describeStage(
                stageItem.stage,
                stageItem.environmentName,
                latestRelease,
                successfulDeployment,
                deployedReleases,
            ));
        }

        const latestActivity: BoardLatestActivityView | null = this.latestActivityOf(attempts, deployedReleases);
        const searchTerms: string[] = [
            brokenProject.name,
            brokenProject.pipelineName ?? "",
            ...brokenProject.packageDescriptions,
            latestRelease?.version ?? "",
            ...stages.map((stage) => `${stage.stage} ${stage.environmentName} ${stage.version ?? ""}`),
            "config error",
        ];
        const hasActiveDeployment: boolean = attempts.some(
            (deployment) => deployment.status === "queued" || deployment.status === "running",
        );
        const view: BoardProjectView = {
            id: null,
            name: brokenProject.name,
            pipelineName: brokenProject.pipelineName,
            packageDescriptions: brokenProject.packageDescriptions,
            latestReleaseId: latestRelease?.id ?? null,
            latestReleaseVersion: latestRelease?.version ?? null,
            latestReleaseAge,
            latestReleaseStatus: latestReleasePresentation?.status ?? null,
            latestReleaseStatusLabel: latestReleasePresentation?.statusLabel ?? null,
            stages,
            latestActivity,
            isBroken: true,
            problem: brokenProject.problem,
            canMakeReleases: false,
            filterCategory: "attention",
            visualTone: "failure",
            attentionOrder: 0,
            sortPriority: 0,
            searchIndex: searchTerms.join(" ").toLowerCase(),
        };
        const result: BoardProjectResult = {
            view,
            isLive: hasActiveDeployment,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // describes the last successful deployment to one environment without letting a later failed attempt replace it
    private describeStage(
        stageName: string,
        environmentName: string,
        latestRelease: ReleaseRecord | null,
        successfulDeployment: DeploymentRecord | null,
        deployedReleases: Map<string, ReleaseRecord>,
    ): BoardStageView {
        let deployedRelease: ReleaseRecord | null = null;
        let deployed: TimeView | null = null;

        if (successfulDeployment !== null) {
            deployedRelease = deployedReleases.get(successfulDeployment.releaseId) ?? null;
            deployed = pageFormatModule.formatTime(successfulDeployment.endedAt ?? successfulDeployment.requestedAt);
        }

        const isUpToDate: boolean = successfulDeployment !== null
            && latestRelease !== null
            && successfulDeployment.releaseId === latestRelease.id;
        const result: BoardStageView = {
            stage: stageName,
            environmentName,
            hasDeployment: successfulDeployment !== null,
            deploymentId: successfulDeployment?.id ?? null,
            releaseId: deployedRelease?.id ?? null,
            version: deployedRelease?.version ?? null,
            deployed,
            isUpToDate,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // describes the newest request among all environments of a project
    private latestActivityOf(
        attempts: DeploymentRecord[],
        deployedReleases: Map<string, ReleaseRecord>,
    ): BoardLatestActivityView | null {
        let result: BoardLatestActivityView | null = null;
        let latestDeployment: DeploymentRecord | null = null;

        for (const attempt of attempts) {
            const isNewer: boolean = latestDeployment === null
                || attempt.requestedAt.getTime() > latestDeployment.requestedAt.getTime()
                || (attempt.requestedAt.getTime() === latestDeployment.requestedAt.getTime()
                    && attempt.id > latestDeployment.id);

            if (isNewer) {
                latestDeployment = attempt;
            }
        }

        if (latestDeployment !== null) {
            const environmentName: string = this.deployServer.environmentNameOf(
                latestDeployment.environmentId,
                latestDeployment.environmentName,
            ) ?? latestDeployment.environmentId;
            const activityStatus: ActivityStatusPresentation = describeActivityStatus(latestDeployment.status);
            result = {
                deploymentId: latestDeployment.id,
                releaseId: latestDeployment.releaseId,
                status: latestDeployment.status,
                statusLabel: activityStatus.statusLabel,
                statusNote: activityStatus.statusNote,
                version: deployedReleases.get(latestDeployment.releaseId)?.version ?? null,
                environmentName,
                stage: latestDeployment.stage,
                requested: pageFormatModule.formatTime(latestDeployment.requestedAt),
                requestedByName: latestDeployment.requestedByName,
            };
        }

        return result;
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
    // builds the system readiness pills, ordering alerts ahead of healthy checks; the template only shows alerts
    private buildReadinessPills(
        configRepoCount: number,
        failedConfigRepoCount: number,
        missingCredentialCount: number,
        sshAlertCount: number,
        mismatchedWorkerCount: number,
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

        const pills: BoardReadinessPillView[] = [
            configPill,
            credentialsPill,
            sshPill,
            oidcPill,
        ];

        if (mismatchedWorkerCount > 0) {
            pills.push({
                label: `Workers · ${mismatchedWorkerCount} version mismatch →`,
                pillClass: " action-needed",
                href: "/workers",
                title: `${mismatchedWorkerCount} online workdog worker(s) differ from server bundle v${workerInstallModule.WORKDOG_HTTP_VERSION}`,
                priority: 1,
            });
        }

        const result: BoardReadinessPillView[] = pills.sort((left, right) => left.priority - right.priority);

        return result;
    }
}

// =====================================================================================================================
// groups deployment records by releaseId in a single pass
function groupDeploymentsByRelease(deployments: readonly DeploymentRecord[]): Map<string, DeploymentRecord[]> {
    const result: Map<string, DeploymentRecord[]> = new Map();

    for (const deployment of deployments) {
        const existing: DeploymentRecord[] | undefined = result.get(deployment.releaseId);

        if (existing !== undefined) {
            existing.push(deployment);
        }
        else {
            result.set(deployment.releaseId, [deployment]);
        }
    }

    return result;
}

// =====================================================================================================================
// derives the Latest release column's left-border status from the most recent deployment outcome per environment
function describeLatestReleaseStatus(attempts: readonly DeploymentRecord[]): LatestReleaseStatusPresentation {
    const latestByEnvironment: Map<string, DeploymentRecord> = new Map();

    for (const attempt of attempts) {
        const existing: DeploymentRecord | undefined = latestByEnvironment.get(attempt.environmentId);
        const isNewer: boolean = existing === undefined
            || attempt.requestedAt.getTime() > existing.requestedAt.getTime()
            || (attempt.requestedAt.getTime() === existing.requestedAt.getTime() && attempt.id > existing.id);

        if (isNewer) {
            latestByEnvironment.set(attempt.environmentId, attempt);
        }
    }

    const outcomes: DeploymentRecord[] = [...latestByEnvironment.values()];
    const hasActiveOutcome: boolean = outcomes.some(
        (item) => item.status === "running" || item.status === "queued",
    );
    const hasFailedOutcome: boolean = outcomes.some((item) => item.status === "failure");
    let result: LatestReleaseStatusPresentation;

    if (outcomes.length === 0) {
        result = {
            status: "new",
            statusLabel: "New release, not yet deployed",
        };
    }
    else if (hasActiveOutcome) {
        result = {
            status: "running",
            statusLabel: "Deployment in progress",
        };
    }
    else if (hasFailedOutcome) {
        result = {
            status: "failure",
            statusLabel: "Latest deployment failed",
        };
    }
    else {
        result = {
            status: "success",
            statusLabel: "Deployed successfully",
        };
    }

    return result;
}

// =====================================================================================================================
// accessible label and optional inline exception note shown beside the Latest activity environment heading
type ActivityStatusPresentation = {
    statusLabel: string;
    statusNote: string | null;
};

// =====================================================================================================================
// maps a deployment RunStatus to its accessible status word and non-success inline indicator
function describeActivityStatus(status: RunStatus): ActivityStatusPresentation {
    let result: ActivityStatusPresentation;

    if (status === "failure") {
        result = {
            statusLabel: "failed",
            statusNote: "failed",
        };
    }
    else if (status === "running") {
        result = {
            statusLabel: "running",
            statusNote: "running",
        };
    }
    else if (status === "queued") {
        result = {
            statusLabel: "queued",
            statusNote: "queued",
        };
    }
    else {
        result = {
            statusLabel: "succeeded",
            statusNote: null,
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
    attempts: readonly DeploymentRecord[],
): ProjectClassification {
    const hasFailure: boolean = isBroken || attempts.some((attempt) => attempt.status === "failure");
    const hasActiveRun: boolean = attempts.some(
        (attempt) => attempt.status === "running" || attempt.status === "queued",
    );
    const hasStages: boolean = stages.length > 0;
    const isEveryStageCurrent: boolean = stages.every((stage) => stage.isUpToDate);
    const isAllUpToDate: boolean = hasLatestRelease && hasStages && isEveryStageCurrent;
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
