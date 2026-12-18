import type { DeploymentRecord } from "@quantgebra/yarddog-runtime/deploy/DeploymentRecord.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { PipelineStage } from "@quantgebra/yarddog-config/deploy/config/Pipeline.ts";
import type { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";

// =====================================================================================================================
// the visual state of one pipeline stage for a given release
export type ReleaseStageState = "success" | "running" | "queued" | "failure" | "next" | "locked";

// =====================================================================================================================
// one stage chip in a release's pipeline progression track
export type ReleaseStageProgressView = {
    stage: string;
    environmentName: string;
    state: ReleaseStageState;
    releaseId: string;
    deploymentId: string | null;
    hasDeployment: boolean;
    isNext: boolean;
    isOutOfOrder: boolean;
    summary: string;
    shouldShowArrow: boolean;
};

// =====================================================================================================================
// a stage that is currently open for this release to be deployed to next
export type ReleaseNextStageView = {
    stage: string;
    environmentName: string;
    hasFailedLastTime: boolean;
};

// =====================================================================================================================
// a stage where a deployment of this release is currently waiting or running
export type ReleaseActiveStageView = {
    stage: string;
    environmentName: string;
    status: "queued" | "running";
    deploymentId: string;
};

// =====================================================================================================================
// how far a release has moved through its project's pipeline, what is active now, and which stage(s) come next
export type ReleaseProgressView = {
    pipelineName: string;
    succeededCount: number;
    totalCount: number;
    furthestStage: string | null;
    furthestEnvironment: string | null;
    progressLabel: string;
    isComplete: boolean;
    hasActive: boolean;
    activeStages: ReleaseActiveStageView[];
    hasNext: boolean;
    nextStages: ReleaseNextStageView[];
    stages: ReleaseStageProgressView[];
};

// =====================================================================================================================
// groups a list of deployments by their release id, preserving their order (latest request first)
export function groupDeploymentsByRelease(deployments: DeploymentRecord[]): Map<string, DeploymentRecord[]> {
    const result: Map<string, DeploymentRecord[]> = new Map();

    for (const deployment of deployments) {
        const list: DeploymentRecord[] = result.get(deployment.releaseId) ?? [];

        list.push(deployment);
        result.set(deployment.releaseId, list);
    }

    return result;
}

// =====================================================================================================================
// summarizes how far a release has progressed through its project's pipeline and what stage(s) can be deployed next
export function describeReleaseProgress(
    project: Project<Release>,
    releaseId: string,
    deployments: DeploymentRecord[],
): ReleaseProgressView {
    const succeededStageNames: Set<string> = new Set();
    const latestByStage: Map<string, DeploymentRecord> = new Map();

    for (const deployment of deployments) {
        if (!latestByStage.has(deployment.stage)) {
            latestByStage.set(deployment.stage, deployment);
        }

        if (deployment.status === "success") {
            succeededStageNames.add(deployment.stage);
        }
    }

    const pipelineStages: readonly PipelineStage[] = project.pipeline.stages;
    const hasDependents: Set<string> = new Set();

    for (const stage of pipelineStages) {
        for (const prerequisite of stage.after) {
            hasDependents.add(prerequisite);
        }
    }

    const terminalStages: PipelineStage[] = pipelineStages.filter((stage) => !hasDependents.has(stage.name));
    const hasTerminals: boolean = terminalStages.length > 0;
    const haveAllTerminalsSucceeded: boolean = terminalStages.every((stage) => succeededStageNames.has(stage.name));
    const isComplete: boolean = hasTerminals && haveAllTerminalsSucceeded;
    const isLinear: boolean = isLinearPipeline(pipelineStages);

    const stages: ReleaseStageProgressView[] = [];
    const activeStages: ReleaseActiveStageView[] = [];
    const nextStages: ReleaseNextStageView[] = [];
    const failedStages: string[] = [];
    let succeededCount: number = 0;
    let furthestStage: string | null = null;
    let furthestEnvironment: string | null = null;

    for (let index: number = 0; index < pipelineStages.length; index++) {
        const stage: PipelineStage | undefined = pipelineStages[index];

        if (stage === undefined) {
            continue;
        }

        const environment: Environment = project.environmentOf(stage.name);
        const latestDeployment: DeploymentRecord | null = latestByStage.get(stage.name) ?? null;
        const hasSucceeded: boolean = succeededStageNames.has(stage.name);
        const isDeployable: boolean = project.pipeline.isDeployable(stage.name, succeededStageNames);
        const state: ReleaseStageState = stageStateOf(latestDeployment, hasSucceeded, isDeployable, isComplete);

        if (hasSucceeded) {
            succeededCount++;
            furthestStage = stage.name;
            furthestEnvironment = environment.name;
        }

        const latestStatus: RunStatus | null = latestDeployment === null ? null : latestDeployment.status;
        const isActive: boolean = latestStatus === "running" || latestStatus === "queued";

        if (latestDeployment !== null) {
            if (latestDeployment.status === "running" || latestDeployment.status === "queued") {
                activeStages.push({
                    stage: stage.name,
                    environmentName: environment.name,
                    status: latestDeployment.status,
                    deploymentId: latestDeployment.id,
                });
            }
            else if (latestDeployment.status === "failure") {
                failedStages.push(stage.name);
            }
        }

        if (!isComplete && isDeployable) {
            const isNotYetDone: boolean = !hasSucceeded && !isActive;

            if (isNotYetDone) {
                nextStages.push({
                    stage: stage.name,
                    environmentName: environment.name,
                    hasFailedLastTime: latestStatus === "failure",
                });
            }
        }

        const shouldShowArrow: boolean = isLinear && index < pipelineStages.length - 1;

        stages.push({
            stage: stage.name,
            environmentName: environment.name,
            state,
            releaseId,
            deploymentId: latestDeployment === null ? null : latestDeployment.id,
            hasDeployment: latestDeployment !== null,
            isNext: state === "next",
            isOutOfOrder: latestDeployment !== null && latestDeployment.isOutOfOrder,
            summary: stageSummaryOf(stage, environment.name, state),
            shouldShowArrow,
        });
    }

    const totalCount: number = pipelineStages.length;
    const progressLabel: string = progressLabelOf({
        isComplete,
        activeStages,
        furthestStage,
        failedStages,
        succeededCount,
        totalCount,
    });

    return {
        pipelineName: project.pipeline.name,
        succeededCount,
        totalCount,
        furthestStage,
        furthestEnvironment,
        progressLabel,
        isComplete,
        hasActive: activeStages.length > 0,
        activeStages,
        hasNext: nextStages.length > 0,
        nextStages,
        stages,
    };
}

// =====================================================================================================================
// whether the stages form a single straight chain with no branches or joins
function isLinearPipeline(stages: readonly PipelineStage[]): boolean {
    let result: boolean = true;

    for (let index: number = 0; index < stages.length; index++) {
        const stage: PipelineStage | undefined = stages[index];

        if (stage === undefined) {
            continue;
        }

        if (index === 0) {
            if (stage.after.length !== 0) {
                result = false;
            }
        }
        else {
            const previousStage: PipelineStage | undefined = stages[index - 1];
            const doesFollowPreviousOnly: boolean = stage.after.length === 1 && stage.after[0] === previousStage?.name;

            if (!doesFollowPreviousOnly) {
                result = false;
            }
        }
    }

    return result;
}

// =====================================================================================================================
// resolves the single visual state of a stage for a release
function stageStateOf(
    latestDeployment: DeploymentRecord | null,
    hasSucceeded: boolean,
    isDeployable: boolean,
    isComplete: boolean,
): ReleaseStageState {
    let result: ReleaseStageState = "locked";
    const latestStatus: RunStatus | null = latestDeployment === null ? null : latestDeployment.status;
    const isNext: boolean = isDeployable && !isComplete;

    if (latestStatus === "running") {
        result = "running";
    }
    else if (latestStatus === "queued") {
        result = "queued";
    }
    else if (latestStatus === "failure") {
        result = "failure";
    }
    else if (hasSucceeded) {
        result = "success";
    }
    else if (isNext) {
        result = "next";
    }

    return result;
}

// =====================================================================================================================
// human-readable tooltip text describing one stage chip
function stageSummaryOf(stage: PipelineStage, environmentName: string, state: ReleaseStageState): string {
    let detail: string;

    if (state === "success") {
        detail = "deployed successfully";
    }
    else if (state === "running") {
        detail = "deployment running";
    }
    else if (state === "queued") {
        detail = "deployment queued";
    }
    else if (state === "failure") {
        detail = "last deployment failed";
    }
    else if (state === "next") {
        detail = "next stage, open to deploy";
    }
    else if (stage.after.length > 0) {
        detail = `waiting for ${stage.after.join(", ")}`;
    }
    else {
        detail = "not deployed";
    }

    return `${stage.name} (${environmentName}): ${detail}`;
}

// =====================================================================================================================
// concise status line describing how far a release got across its pipeline
function progressLabelOf(input: {
    isComplete: boolean;
    activeStages: ReleaseActiveStageView[];
    furthestStage: string | null;
    failedStages: string[];
    succeededCount: number;
    totalCount: number;
}): string {
    const ratio: string = `${input.succeededCount}/${input.totalCount} stages`;
    let result: string = `Not deployed yet (${ratio})`;

    if (input.activeStages.length > 0) {
        const names: string = input.activeStages.map((item) => item.stage).join(", ");

        result = `Deploying to ${names} (${ratio})`;
    }
    else if (input.isComplete) {
        if (input.furthestStage !== null) {
            result = `Reached ${input.furthestStage} (${ratio})`;
        }
        else {
            result = `Complete (${ratio})`;
        }
    }
    else if (input.furthestStage !== null) {
        result = `Reached ${input.furthestStage} (${ratio})`;
    }
    else if (input.failedStages.length > 0) {
        result = `Failed in ${input.failedStages.join(", ")} (${ratio})`;
    }

    return result;
}
