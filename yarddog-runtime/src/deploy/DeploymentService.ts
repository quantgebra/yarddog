import * as crypto from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import * as z from "zod";
import type { Actor } from "@quantgebra/yarddog-runtime/authorization/Actor.ts";
import { AuthorizationTarget } from "@quantgebra/yarddog-runtime/authorization/AuthorizationTarget.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import { DeploymentRequest } from "@quantgebra/yarddog-runtime/deploy/DeploymentRequest.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import type { PackageCatalog, PackageVersions } from "@quantgebra/yarddog-runtime/deploy/PackageCatalog.ts";
import type { Process } from "@quantgebra/yarddog-config/automation/config/Process.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import type { SecretReadiness } from "@quantgebra/yarddog-runtime/deploy/SecretReadiness.ts";
import type { PackageRepository } from "@quantgebra/yarddog-config/deploy/config/PackageRepository.ts";
import type {
    PackageRepositoryReadiness,
} from "@quantgebra/yarddog-runtime/deploy/PackageRepositoryReadiness.ts";
import type { TargetReadiness } from "@quantgebra/yarddog-runtime/deploy/TargetReadiness.ts";
import type {
    ReleaseConfiguration,
    ResolvedProcess,
} from "@quantgebra/yarddog-runtime/deploy/ReleaseConfiguration.ts";
import type { BrokenConfiguration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import type { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import type { ProcessRunResponse } from "@quantgebra/yarddog-runtime/automation/ProcessRunResponse.ts";
import type { ProcessRunner } from "@quantgebra/yarddog-runtime/automation/ProcessRunner.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { BrokenProject, ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";
import type { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import { WorkItemRecord } from "@quantgebra/yarddog-runtime/work/WorkItemRecord.ts";

// =====================================================================================================================
// the kind of the work items that carry out deployments
export const DEPLOYMENT_RUN: string = "deployment.run";

// =====================================================================================================================
// what a work item that carries out a deployment carries: the deployment, whose record says the rest
export const DeploymentRunJsonSchema = z.object({ deploymentId: z.string() });
export type DeploymentRunJsonType = z.infer<typeof DeploymentRunJsonSchema>;

// =====================================================================================================================
// where the service finds the projects and the environments when it needs them: the configuration in use, which may be
// replaced while the server runs
export type DeploymentSource = {
    readonly projects: ProjectRegistry<Release>;
    readonly environments: EnvironmentRegistry;
    readonly broken?: BrokenConfiguration | undefined;
};

// =====================================================================================================================
// what the person asks for to start a deployment: the release (by the id of its record) and the environment to deploy
// it to, who asks, where the request comes from, and what they write about why. A release that the pipeline of its
// project does not allow in the environment yet is refused, unless the person says to deploy it anyway and gives a
// reason, which is recorded.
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
// a deployment that has been started: its record, which is waiting for its turn or going on, the process run that
// carries it out, and a promise that settles when the deployment has ended and its record says how. The promise is
// rejected with the error that it ended with when it failed; whoever starts a deployment and does not wait for it must
// catch that.
export type LaunchedDeployment = {
    deployment: DeploymentRecord;
    response: ProcessRunResponse;
    completion: Promise<void>;
};

// =====================================================================================================================
// turns "deploy this release to this environment" into a request, and carries it out. The environments are global and
// each lists its targets; the targets a deployment runs on are those in the chosen environment that the steps of the
// project's process select through their target filters. A deployment is its own record from the moment it is asked
// for, so that it can be seen waiting for its turn, and the person who asked does not wait for it to end: the request
// makes the record and a work item for it, and the worker carries it out when no other deployment of the project to
// one of its targets goes on. A deployment that waits is in the database, so it is still there after a restart.
export class DeploymentService {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the projects that a deployment can be requested for, and the environments, are found as they are now
    private readonly source: DeploymentSource;
    // the database that a deployment that goes on in the background records itself in, a transaction for each thing
    // that happens to it
    private readonly entityManager: EntityManager;
    // what the releases run with: the process of a deployment as its release was made with it
    private readonly releaseConfiguration: ReleaseConfiguration;
    // runs the process of a deployment
    private readonly processRunner: ProcessRunner;
    // tells whether the targets that a deployment uses can be reached, null when nothing is checked (as in tests)
    private readonly readiness: TargetReadiness | null;
    // tells whether the package repositories that a release is made of can be used, null for a server that cannot tell
    private readonly packageReadiness: PackageRepositoryReadiness | null;
    // tells whether the secrets that the variables of an environment and its targets name are there, null for a server
    // that cannot tell
    private readonly secretReadiness: SecretReadiness | null;
    // where those secrets are kept, null for a server that has none
    private readonly secrets: CredentialSource | null;

    // finds out which versions the package repositories have, which a deployment checks before its steps; null for a
    // server that does not check
    private readonly packageCatalog: PackageCatalog | null;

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
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the request to deploy a release to an environment, if it is allowed: the release and the environment exist and
    // the project can be deployed there, the person may deploy to it, a step selects no target of it, and the pipeline
    // allows it. Anything else is a refusal that says why. What it reads, and the snapshot of the current files when
    // they are to be used, is in the caller's transaction; the caller launches the request after it committed.
    public async createRequest(entityManager: EntityManager, input: DeploymentParameters): Promise<DeploymentRequest> {
        const record: ReleaseRecord | null = await ReleaseRecord.findById(entityManager, input.releaseId);

        if (record === null) {
            throw new DeployError("not_found", "There is no such release.");
        }

        // the projects and the environments of one configuration, whichever is in use when the request begins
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

        // a deployment needs both permissions, which are given separately: to deploy the project, and to deploy to the
        // environment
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

        return new DeploymentRequest({
            environment,
            stage,
            release: this.releaseOf(project, record),
            process,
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
    }

    // -----------------------------------------------------------------------------------------------------------------
    // asks for a deployment, in the caller's transaction: the request is checked and planned, and the record of the
    // deployment is made, waiting, with a work item that the worker carries it out with once the transaction committed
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
    // the request of a deployment that was asked for, made again from its record, in the caller's transaction, for the
    // worker to carry it out: the release, the environment as the configuration has it now, which must still be what it
    // was when the deployment was asked for, and the process read from the files that the deployment was asked with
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
    // starts the run of a deployment whose record was made when it was asked for, and returns at once with the
    // deployment as it is followed in memory. What happens next is recorded as it happens. It is called outside any
    // transaction, since what it starts outlives its caller: each thing that happens to the deployment is recorded in a
    // transaction of its own.
    public async launch(request: DeploymentRequest): Promise<LaunchedDeployment> {
        const response: ProcessRunResponse = this.processRunner.start(
            request.toProcessRunRequest(() => this.checkVersions(request.release)),
        );
        const deployment: DeploymentRecord = DeploymentRecord.live(request.recordInput());
        const completion: Promise<void> = this.follow(deployment, response);

        return {
            deployment,
            response,
            completion,
        };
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
    // resolves an environment reference by UUID first, then by exact environment name, then by pipeline stage name on
    // the release's project, reporting broken environments before falling back to getById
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
    // refuses the deployment when a target that its steps use, or a package repository that the release takes packages
    // from, is not ready: what they need that the server keeps, such as the key that a target logs in with and the
    // trust in its machine, or the credential that a package repository logs in with, is not there yet. Said now, with
    // what to do, and not by a step that fails halfway through.
    private async checkReadiness(
        process: Process<Release>,
        environment: Environment,
        project: Project<Release>,
    ): Promise<void> {
        const problems: string[] = [];

        const usedTargets: Set<Target> = new Set(process.steps.flatMap((step) => step.targetsIn(environment.targets)));

        if (this.secretReadiness !== null) {
            problems.push(...this.secretReadiness.secretProblemsOf(environment, [...usedTargets]));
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
    // checks that the pipeline of the project allows the release to be deployed to the stage: it is a first stage, or
    // the release has a path of successful deployments from one up to a stage before it. When it does not, the
    // deployment is refused, unless the caller said to go on, which is then true to be recorded.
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

        return !isDeployable;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the release of the record as a release of the project as it is now, which is refused when the project has changed
    // its packages since the release was made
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
    // that the package repositories have the version of every package of the release, which the run of the deployment
    // checks before its steps, after the request was answered, since it asks other machines: a release is made without
    // asking them. A version that is not there, or a repository that cannot say, fails the deployment with why.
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

            // every repository is asked at the same time, since each is a request to another machine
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
    // follows the process run of a deployment: the deployment starts when the run has had its turn, and ends as the run
    // does, each recorded as it happens. Ends with the error that the run ended with, when
    // it failed.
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
    // changes the record of a deployment as the change says, in a transaction of its own: each thing that happens to a
    // deployment that goes on in the background is an entry point of its own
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
