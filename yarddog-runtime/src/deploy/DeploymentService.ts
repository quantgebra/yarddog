import * as crypto from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import * as z from "zod";
import type { ActionRegistry } from "@quantgebra/workdog-config/actions/action-registry.js";
import { ActionRepositoryRegistry } from "@quantgebra/workdog-config/actions/action-repository-registry.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { Step } from "@quantgebra/workdog-config/automation/step.js";
import type { CredentialSource } from "@quantgebra/workdog-config/core/credential-source.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import type {
    ActionResolver,
    ResolvedProcessActions,
} from "@quantgebra/workdog-runtime/actions/action-resolver.js";
import type { ProcessRunResponse } from "@quantgebra/workdog-runtime/automation/process-run-response.js";
import type { ProcessRunner } from "@quantgebra/workdog-runtime/automation/process-runner.js";
import type { ProcessRun } from "@quantgebra/workdog-runtime/records/process-run.js";
import { WorkItemRecord } from "@quantgebra/workdog-runtime/records/work-item-record.js";
import type { BrokenConfiguration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { BrokenProject, ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { DeploymentRequest } from "@quantgebra/yarddog-runtime/deploy/DeploymentRequest.ts";
import type { PackageCatalog, PackageVersions } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type {
    PackageRepositoryReadiness,
} from "@quantgebra/yarddog-runtime/deploy/PackageRepositoryReadiness.ts";
import { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type {
    ReleaseConfiguration,
    ResolvedProcess,
} from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { SecretReadiness } from "@quantgebra/yarddog-runtime/deploy/SecretReadiness.ts";
import type { TargetReadiness } from "@quantgebra/yarddog-runtime/deploy/TargetReadiness.ts";

// =====================================================================================================================
// the kind of the work items that carry out deployments
export const DEPLOYMENT_RUN: string = "deployment.run";

// =====================================================================================================================
// what a work item that carries out a deployment carries: the deployment, whose record says the rest
export const DeploymentRunJsonSchema = z.object({ deploymentId: z.string() });
export type DeploymentRunJsonType = z.infer<typeof DeploymentRunJsonSchema>;

// =====================================================================================================================
// where the service finds the projects, environments, and action registries when it needs them
export type DeploymentSource = {
    readonly projects: ProjectRegistry<Release>;
    readonly environments: EnvironmentRegistry;
    readonly actionRepositories?: ActionRepositoryRegistry | undefined;
    readonly actions?: ActionRegistry | undefined;
    readonly broken?: BrokenConfiguration | undefined;
};

// =====================================================================================================================
// what the person asks for to start a deployment
export type DeploymentParameters = {
    releaseId: string;
    environmentId: string;
    actor: Actor;
    source: string;
    note?: string | undefined;
    isOutOfOrderAllowed?: boolean | undefined;
    shouldUseCurrentConfig?: boolean | undefined;
};

// =====================================================================================================================
// a deployment that has been started: its record, the process run response, and its completion promise
export type LaunchedDeployment = {
    deployment: DeploymentRecord;
    response: ProcessRunResponse;
    completion: Promise<void>;
};

// =====================================================================================================================
// turns "deploy this release to this environment" into a request, and carries it out
export class DeploymentService {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the projects that a deployment can be requested for, and the environments, are found as they are now
    private readonly source: DeploymentSource;
    // the database that a deployment that goes on in the background records itself in
    private readonly entityManager: EntityManager;
    // what the releases run with: the process of a deployment as its release was made with it
    private readonly releaseConfiguration: ReleaseConfiguration;
    // runs the process of a deployment
    private readonly processRunner: ProcessRunner;
    // tells whether the targets that a deployment uses can be reached, null when nothing is checked
    private readonly readiness: TargetReadiness | null;
    // tells whether the package repositories that a release is made of can be used, null for a server that cannot tell
    private readonly packageReadiness: PackageRepositoryReadiness | null;
    // tells whether the secrets that the variables of an environment, targets, and steps name are there
    private readonly secretReadiness: SecretReadiness | null;
    // where those secrets are kept, null for a server that has none
    private readonly secrets: CredentialSource | null;
    // finds out which versions the package repositories have, which a deployment checks before its steps
    private readonly packageCatalog: PackageCatalog | null;
    // resolves local, directory, npm, and git reusable actions outside DB transactions before steps start
    private readonly actionResolver: ActionResolver | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        source: DeploymentSource,
        entityManager: EntityManager,
        releaseConfiguration: ReleaseConfiguration,
        processRunner: ProcessRunner,
        readiness: TargetReadiness | null = null,
        packageReadiness: PackageRepositoryReadiness | null = null,
        secretReadiness: SecretReadiness | null = null,
        secrets: CredentialSource | null = null,
        packageCatalog: PackageCatalog | null = null,
        actionResolver: ActionResolver | null = null,
    ) {
        this.source = source;
        this.entityManager = entityManager;
        this.releaseConfiguration = releaseConfiguration;
        this.processRunner = processRunner;
        this.readiness = readiness;
        this.packageReadiness = packageReadiness;
        this.secretReadiness = secretReadiness;
        this.secrets = secrets;
        this.packageCatalog = packageCatalog;
        this.actionResolver = actionResolver;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the request to deploy a release to an environment, if it is allowed
    public async createRequest(entityManager: EntityManager, input: DeploymentParameters): Promise<DeploymentRequest> {
        const record: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, input.releaseId);

        if (record === null) {
            throw new DeployError("not_found", "There is no such release.");
        }

        const projects: ProjectRegistry<Release> = this.source.projects;
        const environments: EnvironmentRegistry = this.source.environments;

        if (!projects.has(record.projectId)) {
            const brokenProject: BrokenProject | null = this.findBrokenProjectById(record.projectId);

            if (brokenProject !== null) {
                throw new DeployError(
                    "refused",
                    `The project "${brokenProject.name}" cannot be deployed while its configuration has an error: `
                    + brokenProject.problem,
                );
            }

            throw new DeployError("refused", "The project of this release is no longer in the configuration.");
        }

        const project: Project<Release> = projects.get(record.projectId);
        const environment: Environment = this.resolveEnvironment(project, environments, input.environmentId);

        if (!project.hasEnvironment(environment.id)) {
            const inProject: string = project.environments().map((item) => item.name).join(", ");

            throw new DeployError(
                "refused",
                `The environment "${environment.name}" is not a stage of the pipeline "${project.pipeline.name}" of `
                + `project "${project.name}", whose environments are: ${inProject}.`,
            );
        }

        if (!input.actor.can("deploy", AuthorizationTarget.fromProject(project))) {
            throw new DeployError("forbidden", `You may not deploy the project "${project.name}".`);
        }

        if (!input.actor.can("deploy-to", AuthorizationTarget.fromEnvironment(environment))) {
            throw new DeployError("forbidden", `You may not deploy to the environment "${environment.name}".`);
        }

        const note: string = (input.note ?? "").trim();

        if (input.isOutOfOrderAllowed === true && note === "") {
            throw new DeployError("invalid_request", "A reason is needed to deploy a release out of order.");
        }

        const stage: string = project.stageOf(environment.id);
        const shouldUseCurrent: boolean = input.shouldUseCurrentConfig === true;

        if (shouldUseCurrent && note === "") {
            throw new DeployError(
                "invalid_request",
                "A reason is needed to deploy with the current configuration and not the release's.",
            );
        }

        const resolvedProcess: ResolvedProcess = await this.releaseConfiguration.deployProcessOf(
            entityManager,
            project,
            record,
            shouldUseCurrent,
        );
        const process: Process<Release> = resolvedProcess.process;
        const unselectedSteps: Step<Release>[] = process.stepsWithoutTargets(environment.targets);

        if (unselectedSteps.length > 0) {
            const stepNames: string = unselectedSteps.map((step) => `"${step.name}"`).join(", ");
            const inEnvironment: number = environment.targets.length;

            throw new DeployError(
                "refused",
                `No target in environment "${environment.name}" is selected by the target filter of the step(s) `
                + `${stepNames} of project "${project.name}" (${inEnvironment} target(s) belong to the environment).`,
            );
        }

        await this.checkReadiness(process, environment, project);

        const isOutOfOrder: boolean = await this.isPipelineChecked(entityManager, project, stage, record, input);
        const result: DeploymentRequest = new DeploymentRequest({
            environment,
            stage,
            release: this.releaseOf(project, record),
            process,
            actions: resolvedProcess.actions,
            releaseId: record.id,
            source: input.source,
            requestedBy: input.actor.userId,
            requestedByName: input.actor.displayName,
            note: note || null,
            requestedAt: new Date().toISOString(),
            isOutOfOrder,
            configHash: resolvedProcess.configHash,
            isCurrentConfigUsed: shouldUseCurrent,
            environmentHash: this.releaseConfiguration.fingerprintOf(environment),
            configOrigins: this.releaseConfiguration.originsNow(),
            secrets: this.secrets,
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a deployment, in the caller's transaction
    public async requestDeployment(
        entityManager: EntityManager,
        parameters: DeploymentParameters,
    ): Promise<DeploymentRecord> {
        const request: DeploymentRequest = await this.createRequest(entityManager, parameters);
        const result: DeploymentRecord = DeploymentRecord.create(entityManager, request.recordInput());
        const payload: DeploymentRunJsonType = { deploymentId: result.id };

        WorkItemRecord.create(
            entityManager,
            {
                id: crypto.randomUUID(),
                kind: DEPLOYMENT_RUN,
                payload,
                lockScopes: request.lockScopes(),
                requestedBy: request.requestedBy,
                requestedByName: request.requestedByName,
                requestedAt: new Date(request.requestedAt),
            },
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the request of a deployment that was asked for, made again from its record, in the caller's transaction
    public async planRun(entityManager: EntityManager, deploymentId: string): Promise<DeploymentRequest> {
        const deployment: DeploymentRecord | null = await DeploymentRecord.findById(entityManager, deploymentId);

        if (deployment === null) {
            throw new DeployError("not_found", "There is no such deployment.");
        }

        const releaseRecord: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, deployment.releaseId);
        const projects: ProjectRegistry<Release> = this.source.projects;
        const environments: EnvironmentRegistry = this.source.environments;

        if (releaseRecord === null || !projects.has(deployment.projectId)) {
            throw new DeployError("refused", "The release or its project is no longer there.");
        }

        const environment: Environment | undefined = environments.all().find(
            (item) => item.id === deployment.environmentId,
        );

        if (environment === undefined) {
            throw new DeployError("refused", "The environment is no longer in the configuration.");
        }

        const project: Project<Release> = projects.get(deployment.projectId);
        const environmentHash: string = this.releaseConfiguration.fingerprintOf(environment);

        if (deployment.environmentHash !== "" && environmentHash !== deployment.environmentHash) {
            throw new DeployError(
                "refused",
                `The environment "${environment.name}" changed since the deployment was asked for, so it was not `
                + "carried out. Ask for it again to deploy to the environment as it is now.",
            );
        }

        const resolvedProcess: ResolvedProcess = await this.releaseConfiguration.deployProcessWith(
            entityManager,
            project,
            releaseRecord,
            deployment.configHash,
        );
        const result: DeploymentRequest = new DeploymentRequest({
            requestId: deployment.id,
            processRunId: deployment.processRunId,
            environment,
            stage: deployment.stage,
            release: this.releaseOf(project, releaseRecord),
            process: resolvedProcess.process,
            actions: resolvedProcess.actions,
            releaseId: releaseRecord.id,
            source: deployment.source,
            requestedBy: deployment.requestedBy,
            requestedByName: deployment.requestedByName,
            note: deployment.note,
            requestedAt: deployment.requestedAt.toISOString(),
            isOutOfOrder: deployment.isOutOfOrder,
            configHash: resolvedProcess.configHash,
            isCurrentConfigUsed: deployment.isCurrentConfigUsed,
            environmentHash,
            configOrigins: deployment.configOrigins ?? [],
            secrets: this.secrets,
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // starts the run of a deployment outside any database transaction
    public async launch(request: DeploymentRequest): Promise<LaunchedDeployment> {
        const response: ProcessRunResponse = this.processRunner.start(
            request.toProcessRunRequest(() => this.prepareBeforeSteps(request)),
        );
        const deployment: DeploymentRecord = DeploymentRecord.live(request.recordInput());
        const completion: Promise<void> = this.follow(deployment, response);
        const result: LaunchedDeployment = {
            deployment,
            response,
            completion,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks package versions and resolves any reusable ActionStep bundles outside DB transactions before steps run
    private async prepareBeforeSteps(request: DeploymentRequest): Promise<void> {
        await this.checkVersions(request.release);

        if (this.actionResolver !== null) {
            const resolvedActions: ResolvedProcessActions = await this.actionResolver.resolveForProcess({
                runId: request.processRunId,
                processItem: request.process,
                catalog: {
                    actionRegistry: request.actions,
                    actionRepositoryRegistry: this.source.actionRepositories ?? new ActionRepositoryRegistry([]),
                },
                credentialSource: this.secrets,
            });
            request.release.bindDeploymentContext({
                environmentName: request.environment.name,
                credentialSource: this.secrets,
                resolvedActionsByKey: resolvedActions.bundlesByKey,
                fallbackActions: request.actions,
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds a broken project definition by UUID when partial configuration loading isolated it
    private findBrokenProjectById(projectId: string): BrokenProject | null {
        const brokenProjects: BrokenProject[] = this.source.broken?.projects ?? [];
        const matched: BrokenProject | undefined = brokenProjects.find((candidate) => candidate.id === projectId);
        const result: BrokenProject | null = matched ?? null;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves an environment reference by UUID first, then by exact environment name, then by pipeline stage name
    private resolveEnvironment(
        project: Project<Release>,
        environments: EnvironmentRegistry,
        reference: string,
    ): Environment {
        const trimmed: string = reference.trim();
        let result: Environment;

        if (environments.hasById(trimmed)) {
            result = environments.getById(trimmed);
        }
        else if (environments.hasByName(trimmed)) {
            result = environments.getByName(trimmed);
        }
        else if (project.pipeline.stageNames().includes(trimmed)) {
            result = project.environmentOf(trimmed);
        }
        else {
            const brokenEnvironment: BrokenEnvironment | null = this.findBrokenEnvironment(trimmed);

            if (brokenEnvironment !== null) {
                throw new DeployError(
                    "refused",
                    `The environment "${brokenEnvironment.name}" cannot be deployed to while its configuration has an `
                    + `error: ${brokenEnvironment.problem}`,
                );
            }

            result = environments.getById(trimmed);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds a broken environment definition by UUID or exact name when partial configuration loading isolated it
    private findBrokenEnvironment(lookup: string): BrokenEnvironment | null {
        let result: BrokenEnvironment | null = null;
        const brokenEnvironments: BrokenEnvironment[] = this.source.broken?.environments ?? [];
        const byId: BrokenEnvironment | undefined = brokenEnvironments.find(
            (candidate) => candidate.id !== null && candidate.id === lookup,
        );

        if (byId !== undefined) {
            result = byId;
        }
        else {
            const byName: BrokenEnvironment | undefined = brokenEnvironments.find(
                (candidate) => candidate.name === lookup,
            );

            if (byName !== undefined) {
                result = byName;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // refuses the deployment when a target, secret, or package repository that its steps use is not ready
    private async checkReadiness(
        process: Process<Release>,
        environment: Environment,
        project: Project<Release>,
    ): Promise<void> {
        const problems: string[] = [];
        const usedTargets: Set<Target> = new Set(process.steps.flatMap((step) => step.targetsIn(environment.targets)));

        if (this.secretReadiness !== null) {
            problems.push(...this.secretReadiness.secretProblemsOf(environment, [...usedTargets], process));
        }

        if (this.readiness !== null) {
            for (const target of usedTargets) {
                const problem: string | null = await this.readiness.problemOf(target);

                if (problem !== null) {
                    problems.push(problem);
                }
            }
        }

        if (this.packageReadiness !== null) {
            const repositories: Set<PackageRepository> = new Set(
                [...project.packages.values()].map((projectPackage) => projectPackage.packageRepository),
            );

            for (const repository of repositories) {
                const problem: string | null = this.packageReadiness.problemOf(repository);

                if (problem !== null) {
                    problems.push(problem);
                }
            }
        }

        if (problems.length > 0) {
            throw new DeployError(
                "refused",
                `The environment "${environment.name}" cannot be deployed to yet: ${problems.join(" ")}`,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks that the pipeline of the project allows the release to be deployed to the stage
    private async isPipelineChecked(
        entityManager: EntityManager,
        project: Project<Release>,
        stage: string,
        record: ReleaseRecord,
        input: DeploymentParameters,
    ): Promise<boolean> {
        const succeededStageNames: Set<string> = await DeploymentRecord.succeededStages(entityManager, record.id);
        const isDeployable: boolean = project.pipeline.isDeployable(stage, succeededStageNames);
        const canGoOn: boolean = input.isOutOfOrderAllowed === true;

        if (!isDeployable && !canGoOn) {
            const earlierStageNames: string = project.pipeline.stageOf(stage).after.join(", ");
            const environmentName: string = project.environmentOf(stage).name;

            throw new DeployError(
                "refused",
                `Release ${record.version} of project "${project.name}" cannot be deployed to `
                + `"${environmentName}" yet: no path of successful deployments leads from a first stage of `
                + `the pipeline "${project.pipeline.name}" to its stage "${stage}". The stages directly before it `
                + `are: ${earlierStageNames}.`,
            );
        }

        const result: boolean = !isDeployable;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release of the record as a release of the project as it is now
    private releaseOf(project: Project<Release>, record: ReleaseRecord): Release {
        let result: Release;

        try {
            result = Release.fromRecord(project, record);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new DeployError(
                "refused",
                `Release ${record.version} does not fit the project as it is now: ${reason}`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks that the package repositories have the version of every package of the release
    private async checkVersions(release: Release): Promise<void> {
        if (this.packageCatalog !== null) {
            const packageCatalog: PackageCatalog = this.packageCatalog;
            const problems: string[] = [];
            const checks: Promise<void>[] = [...release.packages.values()].map(async (releasePackage) => {
                const versions: PackageVersions = await packageCatalog.versionsOf(
                    releasePackage.packageRepository,
                    releasePackage.name,
                );

                if (versions.problem !== null) {
                    problems.push(
                        `the versions of the package "${releasePackage.name}" (${releasePackage.alias}) could not be `
                        + `read from ${releasePackage.packageRepository.name}: ${versions.problem}`,
                    );
                }
                else if (!versions.versions.includes(releasePackage.version)) {
                    problems.push(
                        `${releasePackage.packageRepository.name} has no version "${releasePackage.version}" of the `
                        + `package "${releasePackage.name}" (${releasePackage.alias})`,
                    );
                }
            });

            await Promise.all(checks);

            if (problems.length > 0) {
                throw new DeployError(
                    "refused",
                    `The release ${release.version} cannot be deployed: ${problems.join("; ")}.`,
                );
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // follows the process run of a deployment and records status transitions
    private async follow(deployment: DeploymentRecord, response: ProcessRunResponse): Promise<void> {
        let recordingPromise: Promise<void> = Promise.resolve();

        response.on("processUpdated", (run: ProcessRun) => {
            if (run.status === "running" && deployment.status === "queued") {
                const startedAt: Date = run.startedAt;

                deployment.start(startedAt);
                recordingPromise = recordingPromise.then(
                    () => this.recordChange(
                        deployment.id,
                        (storedDeployment: DeploymentRecord) => storedDeployment.start(startedAt),
                    ),
                );
            }
        });

        let failure: unknown = null;
        let hasFailed: boolean = false;

        try {
            await response.waitForCompletion();
        }
        catch (error) {
            hasFailed = true;
            failure = error;
        }

        await recordingPromise;

        const endedAt: Date = new Date();

        if (hasFailed) {
            deployment.fail(failure, endedAt);
            await this.recordChange(
                deployment.id,
                (storedDeployment: DeploymentRecord) => storedDeployment.fail(failure, endedAt),
            );
        }
        else {
            deployment.succeed(endedAt);
            await this.recordChange(
                deployment.id,
                (storedDeployment: DeploymentRecord) => storedDeployment.succeed(endedAt),
            );
        }

        if (hasFailed) {
            throw failure;
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // changes the record of a deployment in a transaction of its own
    private async recordChange(id: string, change: (storedDeployment: DeploymentRecord) => void): Promise<void> {
        await this.entityManager.transactional(async (entityManager: EntityManager): Promise<void> => {
            const storedDeployment: DeploymentRecord | null = await DeploymentRecord.findById(entityManager, id);

            if (storedDeployment === null) {
                throw new Error(`The deployment ${id} has no record.`);
            }

            change(storedDeployment);
        });
    }
}
