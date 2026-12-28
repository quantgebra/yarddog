import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import * as stepSummaryMarkdownModule from "@quantgebra/workdog-http/ui/step-summary-markdown.js";
import { StepExecution } from "@quantgebra/workdog-runtime/automation/step-execution.js";
import type { StepExecutionJsonType } from "@quantgebra/workdog-runtime/automation/step-execution.js";
import { ProcessRun } from "@quantgebra/workdog-runtime/records/process-run.js";
import type { ProcessRunFilter } from "@quantgebra/workdog-runtime/records/process-run.js";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import { StepRun } from "@quantgebra/workdog-runtime/records/step-run.js";
import { ApiResource } from "@quantgebra/yarddog-server/http/ApiResource.ts";

// =====================================================================================================================
// the target a step ran on, as the api shows it: the id it was recorded under, and the name it had then
type StepTargetResponse = {
    id: string;
    name: string;
};

// =====================================================================================================================
// what the api says about one step run: one step of a process on one target, and how it went, plus optional STEP_OUTPUT
// values and STEP_SUMMARY Markdown when emitted by the step
export type StepRunResponse = {
    stepId: string;
    stepIndex: number;
    stepName: string;
    target: StepTargetResponse;
    status: RunStatus;
    startedAt: string;
    endedAt: string | null;
    errorMessage: string | null;
    outputs?: Record<string, string> | undefined;
    summaryMarkdown?: string | undefined;
    summaryHtml?: string | undefined;
};

// =====================================================================================================================
// structured STEP_OUTPUT key-value dictionary and STEP_SUMMARY Markdown/HTML for one step run
export type StepOutputsResponse = {
    outputs: Record<string, string>;
    summaryMarkdown: string | null;
    summaryHtml: string | null;
};

// =====================================================================================================================
// what the api says about one process run without its steps, as the list of runs shows it
type ProcessRunSummaryResponse = {
    runId: string;
    processId: string;
    processName: string;
    status: RunStatus;
    source: string;
    requestedAt: string;
    startedAt: string;
    endedAt: string | null;
    errorMessage: string | null;
    labels: Record<string, string>;
};

// =====================================================================================================================
// what the api says about one process run: the summary and the steps that ran, in order
export type ProcessRunResponse = ProcessRunSummaryResponse & {
    steps: StepRunResponse[];
};

// =====================================================================================================================
// the recorded output file paths of one step run
export type StepOutputPaths = {
    stdoutPath: string;
    stderrPath: string;
    executionPath: string;
};

// =====================================================================================================================
// the response to a request for the list of process runs
type ProcessRunListResponse = {
    processRuns: ProcessRunSummaryResponse[];
};

// =====================================================================================================================
// the process runs under /api/process-runs
export class ProcessRunsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/process-runs";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.list(request, response).catch(next);
        });
        router.get("/:runId", (request: express.Request, response: express.Response, next: express.NextFunction) => {
            this.show(request, response).catch(next);
        });
        router.get(
            "/:runId/steps/:stepId/stdout",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.showOutput(request, response, "stdout").catch(next);
            },
        );
        router.get(
            "/:runId/steps/:stepId/stderr",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.showOutput(request, response, "stderr").catch(next);
            },
        );
        router.get(
            "/:runId/steps/:stepId/execution",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.showExecution(request, response).catch(next);
            },
        );
        router.get(
            "/:runId/steps/:stepId/outputs",
            (request: express.Request, response: express.Response, next: express.NextFunction) => {
                this.showOutputs(request, response).catch(next);
            },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds one process run with its steps in the caller's transaction; null when no run has that id
    public async findRun(entityManager: EntityManager, runId: string): Promise<ProcessRunResponse | null> {
        let result: ProcessRunResponse | null = null;
        const run: ProcessRun | null = await ProcessRun.findById(entityManager, runId);

        if (run !== null) {
            const steps: StepRun[] = await StepRun.listByRun(entityManager, run.runId);

            result = {
                ...this.summarize(run),
                steps: steps.map((stepRun) => this.describeStep(stepRun)),
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the recorded stdout and stderr file paths for a step of a run in the caller's transaction
    public async findStepOutputPaths(
        entityManager: EntityManager,
        runId: string,
        stepId: string,
    ): Promise<StepOutputPaths | null> {
        let result: StepOutputPaths | null = null;
        const steps: StepRun[] = await StepRun.listByRun(entityManager, runId);
        const stepRun: StepRun | undefined = steps.find((item) => item.stepId === stepId);

        if (stepRun !== undefined) {
            result = {
                stdoutPath: stepRun.stdoutPath,
                stderrPath: stepRun.stderrPath,
                executionPath: StepExecution.pathFor(stepRun.stdoutPath),
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: the most recent process runs that fit the query parameters
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const limit: number | null = ApiResource.limitOf(request);
        const status: RunStatus | undefined | null = ApiResource.statusOf(request);

        if (limit === null) {
            ApiResource.badRequest(response, "limit must be a whole number from 1 to 200");
        }
        else if (status === null) {
            ApiResource.badRequest(response, "status must be running, success or failure");
        }
        else {
            const filter: ProcessRunFilter = {
                processId: ApiResource.textOf(request, "processId"),
                status,
                limit,
            };
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const runs: ProcessRun[] = await requestEntityManager.transactional(
                (entityManager: EntityManager) => ProcessRun.listRecent(entityManager, filter),
            );
            const body: ProcessRunListResponse = { processRuns: runs.map((run) => this.summarize(run)) };

            response.json(body);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a process run that the list of runs shows
    private summarize(run: ProcessRun): ProcessRunSummaryResponse {
        const result: ProcessRunSummaryResponse = {
            runId: run.runId,
            processId: run.processId,
            processName: run.processName,
            status: run.status,
            source: run.source,
            requestedAt: run.requestedAt.toISOString(),
            startedAt: run.startedAt.toISOString(),
            endedAt: run.endedAt?.toISOString() ?? null,
            errorMessage: run.errorMessage,
            labels: run.labels,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{runId}: one process run with its steps, or 404 for an id that no run has
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const runId: string = String(request.params.runId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const body: ProcessRunResponse | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.findRun(entityManager, runId),
        );

        if (body === null) {
            ApiResource.notFound(response);
        }
        else {
            response.json(body);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a step run that the api shows
    private describeStep(stepRun: StepRun): StepRunResponse {
        const hasOutputs: boolean = Object.keys(stepRun.outputs).length > 0;
        const hasSummary: boolean = stepRun.summaryMarkdown !== null && stepRun.summaryMarkdown !== "";
        const result: StepRunResponse = {
            stepId: stepRun.stepId,
            stepIndex: stepRun.stepIndex,
            stepName: stepRun.stepName,
            target: {
                id: stepRun.targetId,
                name: stepRun.targetName,
            },
            status: stepRun.status,
            startedAt: stepRun.startedAt.toISOString(),
            endedAt: stepRun.endedAt?.toISOString() ?? null,
            errorMessage: stepRun.errorMessage,
        };

        if (hasOutputs) {
            result.outputs = { ...stepRun.outputs };
        }

        if (hasSummary && stepRun.summaryMarkdown !== null) {
            result.summaryMarkdown = stepRun.summaryMarkdown;
            result.summaryHtml = stepSummaryMarkdownModule.renderStepSummaryMarkdownHtml(stepRun.summaryMarkdown);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{runId}/steps/{stepId}/stdout and /stderr: what the step printed, as plain text
    private async showOutput(
        request: express.Request,
        response: express.Response,
        stream: "stdout" | "stderr",
    ): Promise<void> {
        const runId: string = String(request.params.runId);
        const stepId: string = String(request.params.stepId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const outputPaths: StepOutputPaths | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.findStepOutputPaths(entityManager, runId, stepId),
        );

        if (outputPaths === null) {
            ApiResource.notFound(response);
        }
        else {
            let file: string = outputPaths.stdoutPath;

            if (stream === "stderr") {
                file = outputPaths.stderrPath;
            }

            response.type("text/plain");
            await new Promise<void>((resolve) => {
                response.sendFile(file, (error: Error | undefined) => {
                    if (error !== undefined && !response.headersSent) {
                        ApiResource.notFound(response);
                    }

                    resolve();
                });
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{runId}/steps/{stepId}/execution: the secret-masked command, environment variables, and files recorded
    private async showExecution(
        request: express.Request,
        response: express.Response,
    ): Promise<void> {
        const runId: string = String(request.params.runId);
        const stepId: string = String(request.params.stepId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const outputPaths: StepOutputPaths | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.findStepOutputPaths(entityManager, runId, stepId),
        );

        if (outputPaths === null) {
            ApiResource.notFound(response);
        }
        else {
            const execution: StepExecutionJsonType | null = await StepExecution.read(outputPaths.stdoutPath);

            if (execution === null) {
                ApiResource.notFound(response);
            }
            else {
                response.status(200).json(execution);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{runId}/steps/{stepId}/outputs: captured STEP_OUTPUT dictionary and rendered XSS-safe STEP_SUMMARY HTML
    private async showOutputs(
        request: express.Request,
        response: express.Response,
    ): Promise<void> {
        const runId: string = String(request.params.runId);
        const stepId: string = String(request.params.stepId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const body: StepOutputsResponse | null = await requestEntityManager.transactional(
            async (entityManager: EntityManager): Promise<StepOutputsResponse | null> => {
                let found: StepOutputsResponse | null = null;
                const steps: StepRun[] = await StepRun.listByRun(entityManager, runId);
                const stepRun: StepRun | undefined = steps.find((item) => item.stepId === stepId);

                if (stepRun !== undefined) {
                    let summaryHtml: string | null = null;

                    if (stepRun.summaryMarkdown !== null && stepRun.summaryMarkdown !== "") {
                        summaryHtml = stepSummaryMarkdownModule.renderStepSummaryMarkdownHtml(stepRun.summaryMarkdown);
                    }

                    found = {
                        outputs: { ...stepRun.outputs },
                        summaryMarkdown: stepRun.summaryMarkdown,
                        summaryHtml,
                    };
                }

                return found;
            },
        );

        if (body === null) {
            ApiResource.notFound(response);
        }
        else {
            response.status(200).json(body);
        }
    }
}
