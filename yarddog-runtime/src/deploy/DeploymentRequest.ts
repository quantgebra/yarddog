import * as crypto from "node:crypto";
import { ActionRegistry } from "@quantgebra/workdog-config/actions/action-registry.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { CredentialSource } from "@quantgebra/workdog-config/core/credential-source.js";
import * as requiredStringModule from "@quantgebra/workdog-config/core/required-string.js";
import * as variablesModule from "@quantgebra/workdog-config/core/variables.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import { ProcessRunRequest } from "@quantgebra/workdog-runtime/automation/process-run-request.js";
import { ProcessRunner } from "@quantgebra/workdog-runtime/automation/process-runner.js";
import type { ConfigOrigin } from "@quantgebra/workdog-runtime/git/config-origin.js";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { DeploymentRecordInput } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";

// =====================================================================================================================
type DeploymentRequestInput = {
    requestId?: string | undefined;
    processRunId?: string | undefined;
    environment: Environment;
    stage: string;
    release: Release;
    process: Process<Release>;
    actions?: ActionRegistry | undefined;
    releaseId: string;
    source: string | undefined;
    requestedBy: string;
    requestedByName: string;
    note: string | null;
    requestedAt: string | undefined;
    isOutOfOrder?: boolean | undefined;
    configHash: string;
    isCurrentConfigUsed: boolean;
    environmentHash: string;
    configOrigins?: ConfigOrigin[] | undefined;
    secrets?: CredentialSource | null | undefined;
};

// =====================================================================================================================
// a request to deploy a release to an environment; the steps of the project's process select which of the environment's
// targets they run on
export class DeploymentRequest {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // unique identifier, generated when the caller does not supply one
    public readonly requestId: string;
    // the id of the run that carries out the deployment, chosen with the request so that its record names the run
    // before the run is started; generated when the caller does not supply one
    public readonly processRunId: string;
    // environment to deploy to
    public readonly environment: Environment;
    // the stage of the project's pipeline that the environment is for the project
    public readonly stage: string;
    // release to deploy
    public readonly release: Release;
    // the process that the deployment runs: the deploy process of the project as the release was made with it
    public readonly process: Process<Release>;
    // local actions from the release snapshot or live configuration
    public readonly actions: ActionRegistry;
    // the id of the record of the release
    public readonly releaseId: string;
    // where the request came from, such as ui, api or cron
    public readonly source: string;
    // id of the user who asked
    public readonly requestedBy: string;
    // name the user had when they asked
    public readonly requestedByName: string;
    // what the person who asked wrote about why, null when they wrote nothing
    public readonly note: string | null;
    // when the request was made
    public readonly requestedAt: string;
    // whether the release is deployed although the pipeline of the project did not allow it yet
    public readonly isOutOfOrder: boolean;
    // the hash of the snapshot of the files that the process was read from, empty when it was not read from one
    public readonly configHash: string;
    // whether the files are the current ones and not the ones that the release was made with, as the person chose
    public readonly isCurrentConfigUsed: boolean;
    // the hash of the files that define the environment and its targets as they are now, empty when not known
    public readonly environmentHash: string;
    // where the configuration in use was read from when the request was made, empty when it is not known
    public readonly configOrigins: ConfigOrigin[];
    // where the secrets that the variables of the environment and its targets name are kept, null when there is none
    private readonly secrets: CredentialSource | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(input: DeploymentRequestInput) {
        this.requestId = input.requestId?.trim() || crypto.randomUUID();
        this.processRunId = input.processRunId ?? ProcessRunner.newRunId();
        this.environment = input.environment;
        this.stage = input.stage;
        this.release = input.release;
        this.process = input.process;
        this.actions = input.actions ?? new ActionRegistry([]);
        this.releaseId = input.releaseId;
        this.source = requiredStringModule.requiredString(input.source, "source");
        this.requestedBy = input.requestedBy;
        this.requestedByName = input.requestedByName;
        this.note = input.note;
        this.requestedAt = requiredStringModule.requiredString(input.requestedAt, "requestedAt");
        this.isOutOfOrder = input.isOutOfOrder ?? false;
        this.configHash = input.configHash;
        this.isCurrentConfigUsed = input.isCurrentConfigUsed;
        this.environmentHash = input.environmentHash;
        this.configOrigins = input.configOrigins ?? [];
        this.secrets = input.secrets ?? null;
        this.release.bindDeploymentContext({
            environmentName: this.environment.name,
            credentialSource: this.secrets,
            fallbackActions: this.actions,
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the record of the deployment is made of
    public recordInput(): DeploymentRecordInput {
        const result: DeploymentRecordInput = {
            id: this.requestId,
            releaseId: this.releaseId,
            processRunId: this.processRunId,
            projectId: this.release.project.id,
            projectName: this.release.project.name,
            environmentId: this.environment.id,
            environmentName: this.environment.name,
            stage: this.stage,
            source: this.source,
            requestedBy: this.requestedBy,
            requestedByName: this.requestedByName,
            note: this.note,
            requestedAt: new Date(this.requestedAt),
            isOutOfOrder: this.isOutOfOrder,
            configHash: this.configHash,
            isCurrentConfigUsed: this.isCurrentConfigUsed,
            environmentHash: this.environmentHash,
            configOrigins: this.configOrigins,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // what the deployment must not run at once with: another deployment of the same project to a target that its steps
    // use, which is what the run waits for too
    public lockScopes(): string[] {
        const scopes: Set<string> = new Set();

        for (const step of this.process.steps) {
            for (const target of step.targetsIn(this.environment.targets)) {
                scopes.add(`deployment:${this.release.project.id}:${target.resourceId()}`);
            }
        }

        const result: string[] = [...scopes].sort();

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // translates the deployment into an automation run: the deploy process runs against the release on each target,
    // after what is checked before its steps
    public toProcessRunRequest(
        beforeSteps: () => Promise<void> = async () => undefined,
    ): ProcessRunRequest<Release> {
        const project: Project<Release> = this.release.project;
        const labels: Record<string, string> = {
            projectId: project.id,
            project: project.name,
            releaseVersion: this.release.version,
            environmentId: this.environment.id,
        };

        for (const releasePackage of this.release.packages.values()) {
            labels[`package.${releasePackage.alias}`] = `${releasePackage.name} ${releasePackage.version}`;
        }

        const result: ProcessRunRequest<Release> = new ProcessRunRequest({
            process: this.process,
            subject: this.release,
            targets: [...this.environment.targets],
            resolveVariables: (target: Target) => variablesModule.mergeVariables(
                this.environment.deploymentVariables(this.secrets),
                target.resolveVariables(this.secrets),
            ),
            lockScope: project.id,
            source: this.source,
            requestedBy: this.requestedBy,
            requestedByName: this.requestedByName,
            requestedAt: this.requestedAt,
            labels,
            beforeSteps,
            runId: this.processRunId,
        });

        return result;
    }
}
