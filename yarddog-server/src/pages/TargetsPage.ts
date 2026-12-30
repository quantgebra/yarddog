import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import * as actorsModule from "../api/Actors.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import * as pageFormatModule from "../ui/PageFormat.js";
import type { TimeView } from "../ui/PageFormat.js";
import { PageResource } from "../ui/PageResource.js";
import type { EntityReadmeView } from "../ui/PageResource.js";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import { SshTarget } from "@quantgebra/workdog-config/targets/ssh-target.js";
import type { SshService, SshTargetRow } from "../ssh/SshService.js";
import { StepRun } from "@quantgebra/workdog-runtime/records/step-run.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// how many recent step runs on a target are read to build its deployed inventory and history
const TARGET_STEP_LIMIT: number = 250;

// =====================================================================================================================
// a target as the list page shows it: nothing about how to reach the machine, such as the host and user of an ssh
// target, so non-administrators never see connection endpoints on the list
type TargetRowView = {
    id: string | null;
    name: string;
    isBroken: boolean;
    problem: string | null;
    kind: string;
    isSsh: boolean;
    type: string;
    environmentNames: string[];
    environmentNamesText: string;
    tags: string[];
    tagsText: string;
    workDirectory: string;
    origin: ConfigSource | null;
    sshStatus: string | null;
    isSshReady: boolean;
    isSshSetupNeeded: boolean;
};

// =====================================================================================================================
// what the list of targets is shown with, including choices for the filter toolbar
type TargetListModel = {
    targets: TargetRowView[];
    totalCount: number;
    sshCount: number;
    environmentNames: string[];
    tags: string[];
    shouldShowSshColumn: boolean;
};

// =====================================================================================================================
// the ssh authentication and host-trust details of an ssh target, shown on the target's detail page to administrators
type TargetSshView = {
    id: string;
    destination: string;
    port: number;
    credentialName: string;
    isDefaultUsed: boolean;
    isCredentialMissing: boolean;
    hostSpec: string | null;
    trusted: string[];
    isTrusted: boolean;
    problem: string | null;
    returnTo: string;
    encodedReturnTo: string;
    csrfToken: string;
};

// =====================================================================================================================
// one entry in the deployed inventory or deployment history of a target
type TargetDeploymentView = {
    id: string;
    status: RunStatus;
    projectId: string | null;
    projectName: string;
    releaseId: string;
    version: string | null;
    packagesSummary: string;
    environmentName: string;
    stage: string;
    stepsOnTarget: number;
    requested: TimeView | null;
    requestedByName: string;
    took: string;
};

// =====================================================================================================================
// one recent step run on a target, including steps from process runs that were not part of a deployment
type TargetStepView = {
    runId: string;
    stepName: string;
    status: RunStatus;
    started: TimeView | null;
    took: string;
};

// =====================================================================================================================
// an environment reference on a target detail page
type TargetEnvironmentLinkView = {
    id: string;
    name: string;
};

// =====================================================================================================================
// what the detail page of one target is shown with
type TargetDetailModel = {
    id: string;
    name: string;
    kind: string;
    isSsh: boolean;
    type: string;
    environments: TargetEnvironmentLinkView[];
    environmentNames: string[];
    tags: string[];
    workDirectory: string;
    origin: ConfigSource | null;
    readme: EntityReadmeView | null;
    isReadmeSelected: boolean;
    ssh: TargetSshView | null;
    sshNotice: string | null;
    sshError: string | null;
    inventory: TargetDeploymentView[];
    history: TargetDeploymentView[];
    recentSteps: TargetStepView[];
};

// =====================================================================================================================
// what the page of a target shows of what ran on it: the projects it holds now, the deployments that reached it, its
// most recent steps, and whether something is going on
type TargetActivity = {
    inventory: TargetDeploymentView[];
    history: TargetDeploymentView[];
    recentSteps: TargetStepView[];
    isLive: boolean;
};

// =====================================================================================================================
// the targets under /targets: the filterable fleet table of targets, and the detail page of one target with its
// environments, tags, admin-only ssh trust controls, deployed inventory and deployment history
export class TargetsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/targets";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.list(request, response)));
        router.get("/:targetId", this.createRequestHandler((request, response) => this.show(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every target, sorted by name, in a scalable filterable table
    private async list(_request: express.Request, response: express.Response): Promise<void> {
        const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
        const sshMap: Map<string, SshTargetRow> = await this.sshReadinessMap(actor);
        const isAdministrator: boolean = actor !== null && actor.can("admin");
        const shouldShowSshColumn: boolean = isAdministrator && this.deployServer.sshService !== null;
        const allTargets: Target[] = this.deployServer.automationServer.targets.all();
        const environmentSet: Set<string> = new Set();
        const tagSet: Set<string> = new Set();
        let sshCount: number = 0;

        const targets: TargetRowView[] = allTargets.map((target: Target) => {
            const isSsh: boolean = target instanceof SshTarget;
            const environmentNames: string[] = this.environmentNamesOf(target.id);
            const tags: string[] = [...target.tags];
            const sshRow: SshTargetRow | undefined = sshMap.get(target.id);
            let sshStatus: string | null = null;
            let isSshReady: boolean = false;
            let isSshSetupNeeded: boolean = false;

            if (isSsh) {
                sshCount++;
            }

            for (const environmentName of environmentNames) {
                environmentSet.add(environmentName);
            }

            for (const tag of tags) {
                tagSet.add(tag);
            }

            if (shouldShowSshColumn && sshRow !== undefined) {
                const isHostTrusted: boolean = sshRow.host !== null && sshRow.host.state === "trusted";
                const isReady: boolean = !sshRow.isCredentialMissing && isHostTrusted && sshRow.problem === null;

                if (isReady) {
                    sshStatus = "trusted";
                    isSshReady = true;
                }
                else {
                    sshStatus = "setup needed";
                    isSshSetupNeeded = true;
                }
            }

            return {
                id: target.id,
                name: target.name,
                isBroken: false,
                problem: null,
                kind: isSsh ? "ssh" : target.type,
                isSsh,
                type: target.type,
                environmentNames,
                environmentNamesText: environmentNames.join(" "),
                tags,
                tagsText: tags.join(" "),
                workDirectory: target.workDirectory,
                origin: this.deployServer.originOf(
                    this.deployServer.automationServer.targets.sources.fileOf(target.id),
                ),
                sshStatus,
                isSshReady,
                isSshSetupNeeded,
            };
        });

        for (const brokenTarget of this.deployServer.liveConfiguration.broken.targets) {
            const brokenKind: string = brokenTarget.type ?? "invalid";
            const brokenTags: string[] = [...brokenTarget.tags];

            for (const tag of brokenTags) {
                tagSet.add(tag);
            }

            targets.push({
                id: brokenTarget.id,
                name: brokenTarget.name,
                isBroken: true,
                problem: brokenTarget.problem,
                kind: brokenKind,
                isSsh: brokenKind === "ssh",
                type: brokenKind,
                environmentNames: [],
                environmentNamesText: "",
                tags: brokenTags,
                tagsText: brokenTags.join(" "),
                workDirectory: brokenTarget.workDirectory ?? "-",
                origin: this.deployServer.originOf(brokenTarget.file),
                sshStatus: null,
                isSshReady: false,
                isSshSetupNeeded: false,
            });
        }

        targets.sort((left, right) => left.name.localeCompare(right.name));

        const model: TargetListModel = {
            targets,
            totalCount: targets.length,
            sshCount,
            environmentNames: [...environmentSet].sort((left, right) => left.localeCompare(right)),
            tags: [...tagSet].sort((left, right) => left.localeCompare(right)),
            shouldShowSshColumn,
        };

        this.send(
            response,
            "targets",
            {
                title: "Targets",
                section: "targets",
                isLive: false,
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ssh readiness by target id for administrators; empty when there is no ssh service or the viewer is not an admin
    private async sshReadinessMap(actor: Actor | null): Promise<Map<string, SshTargetRow>> {
        const result: Map<string, SshTargetRow> = new Map();
        const sshService: SshService | null = this.deployServer.sshService;

        if (actor !== null && actor.can("admin") && sshService !== null) {
            const rows: SshTargetRow[] = await sshService.targetRows();

            for (const row of rows) {
                result.set(row.id, row);
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every environment that includes the given target
    private environmentsOf(targetId: string): TargetEnvironmentLinkView[] {
        return this.deployServer.environments.all()
            .filter((environment: Environment) => environment.targets.some((item: Target) => item.id === targetId))
            .map((environment: Environment) => ({
                id: environment.id,
                name: environment.name,
            }));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of every environment that includes the given target
    private environmentNamesOf(targetId: string): string[] {
        return this.environmentsOf(targetId).map((environment) => environment.name);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{targetId}: one target with its environments, tags, admin ssh trust controls, deployed inventory and history
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const targetId: string = String(request.params.targetId);

        if (this.deployServer.automationServer.targets.hasById(targetId)) {
            const target: Target = this.deployServer.automationServer.targets.getById(targetId);
            const actor: Actor | null = actorsModule.actorOf(this.deployServer, response);
            const isSsh: boolean = target instanceof SshTarget;
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const activity: TargetActivity = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.activityOf(entityManager, target),
            );
            const inventory: TargetDeploymentView[] = activity.inventory;
            const history: TargetDeploymentView[] = activity.history;
            const recentSteps: TargetStepView[] = activity.recentSteps;
            const ssh: TargetSshView | null = await this.sshViewFor(actor, target, response);
            const environments: TargetEnvironmentLinkView[] = this.environmentsOf(target.id);
            let sshNotice: string | null = null;
            let sshError: string | null = null;

            if (ssh !== null) {
                sshNotice = this.queryText(request, "sshNotice") ?? null;
                sshError = this.queryText(request, "sshError") ?? null;
            }

            const model: TargetDetailModel = {
                id: target.id,
                name: target.name,
                kind: isSsh ? "ssh" : target.type,
                isSsh,
                type: target.type,
                environments,
                environmentNames: environments.map((environment) => environment.name),
                tags: [...target.tags],
                workDirectory: target.workDirectory,
                origin: this.deployServer.originOf(
                    this.deployServer.automationServer.targets.sources.fileOf(target.id),
                ),
                readme: this.readmeViewOf(target.readme),
                isReadmeSelected: this.isReadmeTabSelected(request, target.readme !== null),
                ssh,
                sshNotice,
                sshError,
                inventory,
                history,
                recentSteps,
            };

            this.send(
                response,
                "target",
                {
                    title: target.name,
                    section: "targets",
                    isLive: activity.isLive,
                },
                model,
            );
        }
        else {
            this.notFound(response, "target");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what has run on the target and what it holds now, read in the transaction of the request
    private async activityOf(entityManager: EntityManager, target: Target): Promise<TargetActivity> {
        const steps: StepRun[] = await StepRun.listByTarget(entityManager, target.id, TARGET_STEP_LIMIT);
        const stepCountsByRun: Map<string, number> = new Map();

        for (const stepRun of steps) {
            stepCountsByRun.set(stepRun.runId, (stepCountsByRun.get(stepRun.runId) ?? 0) + 1);
        }

        const runIds: string[] = [...stepCountsByRun.keys()];
        const deployments: DeploymentRecord[] = await DeploymentRecord.listByProcessRuns(entityManager, runIds);
        const releasesById: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(
            entityManager,
            deployments.map((deployment) => deployment.releaseId),
        );
        const history: TargetDeploymentView[] = [];
        const seenInventoryKeys: Set<string> = new Set();
        const inventory: TargetDeploymentView[] = [];

        for (const deployment of deployments) {
            const view: TargetDeploymentView = this.describeTargetDeployment(
                deployment,
                stepCountsByRun.get(deployment.processRunId) ?? 1,
                releasesById.get(deployment.releaseId) ?? null,
            );
            const key: string = `${deployment.projectId}::${deployment.environmentId}`;

            history.push(view);

            if (!seenInventoryKeys.has(key)) {
                seenInventoryKeys.add(key);
                inventory.push(view);
            }
        }

        const recentSteps: TargetStepView[] = steps.slice(0, 20).map((stepRun: StepRun) => ({
            runId: stepRun.runId,
            stepName: stepRun.stepName,
            status: stepRun.status,
            started: pageFormatModule.formatTime(stepRun.startedAt),
            took: pageFormatModule.formatDuration(stepRun.startedAt, stepRun.endedAt),
        }));
        const result: TargetActivity = {
            inventory,
            history,
            recentSteps,
            isLive: deployments.some((item) => item.status === "queued" || item.status === "running"),
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // describes one deployment that executed steps on the target, with its release, null when it is not recorded
    private describeTargetDeployment(
        deployment: DeploymentRecord,
        stepsOnTarget: number,
        releaseRecord: ReleaseRecord | null,
    ): TargetDeploymentView {
        const fallbackProjectName: string = deployment.projectName || (releaseRecord?.projectName ?? "");
        const projectName: string = this.deployServer.projectNameOf(deployment.projectId, fallbackProjectName)
            ?? deployment.projectId;
        const projectId: string | null = this.deployServer.projects.has(deployment.projectId)
            ? deployment.projectId
            : null;
        const environmentName: string = this.deployServer.environmentNameOf(
            deployment.environmentId,
            deployment.environmentName,
        ) ?? deployment.environmentId;

        const packagesSummary: string = releaseRecord === null
            ? ""
            : releaseRecord.packages.map((item) => `${item.packageName} ${item.packageVersion}`).join(", ");

        return {
            id: deployment.id,
            status: deployment.status,
            projectId,
            projectName,
            releaseId: deployment.releaseId,
            version: releaseRecord === null ? null : releaseRecord.version,
            packagesSummary,
            environmentName,
            stage: deployment.stage,
            stepsOnTarget,
            requested: pageFormatModule.formatTime(deployment.requestedAt),
            requestedByName: deployment.requestedByName,
            took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // builds the admin-only ssh section for a single ssh target, null for non-ssh targets or non-administrators
    private async sshViewFor(
        actor: Actor | null,
        target: Target,
        response: express.Response,
    ): Promise<TargetSshView | null> {
        let result: TargetSshView | null = null;
        const sshService: SshService | null = this.deployServer.sshService;

        if (actor !== null && actor.can("admin") && sshService !== null && target instanceof SshTarget) {
            const row: SshTargetRow | null = await sshService.targetRow(target.id);

            if (row !== null) {
                const returnTo: string = `/targets/${target.id}`;

                result = {
                    id: row.id,
                    destination: row.destination,
                    port: row.port,
                    credentialName: row.credentialName,
                    isDefaultUsed: row.isDefaultUsed,
                    isCredentialMissing: row.isCredentialMissing,
                    hostSpec: row.host?.endpoint.hostSpec ?? null,
                    trusted: row.host?.trustedFingerprints ?? [],
                    isTrusted: row.host?.state === "trusted",
                    problem: row.problem,
                    returnTo,
                    encodedReturnTo: encodeURIComponent(returnTo),
                    csrfToken: this.csrfToken(response),
                };
            }
        }

        return result;
    }
}
