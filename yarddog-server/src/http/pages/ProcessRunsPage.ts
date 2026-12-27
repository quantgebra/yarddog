import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as pageFormatModule from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import type { OptionView, TimeView } from "@quantgebra/yarddog-server/http/pages/PageFormat.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import * as paginationModule from "@quantgebra/yarddog-server/http/pages/Pagination.ts";
import type { PaginationInput, PaginationView, PaginationWindow } from "@quantgebra/yarddog-server/http/pages/Pagination.ts";
import { ProcessRun } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import type { ProcessRunFilter } from "@quantgebra/yarddog-runtime/automation/ProcessRun.ts";
import * as runViewsModule from "@quantgebra/yarddog-server/http/pages/RunViews.ts";
import type { RunStatus } from "@quantgebra/yarddog-runtime/automation/RunStatus.ts";
import type { RunView, StepView } from "@quantgebra/yarddog-server/http/pages/RunViews.ts";
import { StepRun } from "@quantgebra/yarddog-runtime/automation/StepRun.ts";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";

// =====================================================================================================================
// one row of the list of process runs
type RunRowView = {
    runId: string;
    status: RunStatus;
    processName: string;
    source: string;
    started: TimeView | null;
    took: string;
};

// =====================================================================================================================
// what the list of process runs is shown with
type RunListModel = {
    statuses: OptionView[];
    runs: RunRowView[];
    query: string;
    pagination: PaginationView;
};

// =====================================================================================================================
// the rows and pagination of one process-run-list request
type RunListData = {
    runs: RunRowView[];
    pagination: PaginationView;
};

// =====================================================================================================================
// what the page of one process run is shown with
type RunModel = {
    run: RunView;
    steps: StepView[];
};

// =====================================================================================================================
// a run as it was read for its page, with its steps
type RunWithSteps = {
    run: ProcessRun;
    steps: StepRun[];
};

// =====================================================================================================================
// the process runs under /process-runs: the list of them, the latest first, which can be narrowed by status, and the
// page of one with what its steps printed
export class ProcessRunsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/process-runs";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", this.createRequestHandler((request, response) => this.list(request, response)));
        router.get("/:runId", this.createRequestHandler((request, response) => this.show(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: one page of process runs that fit the filters and search text
    private async list(request: express.Request, response: express.Response): Promise<void> {
        const status: RunStatus | undefined = this.queryStatus(request);
        const query: string = this.queryText(request, "q")?.trim() ?? "";
        const input: PaginationInput = paginationModule.paginationInputOf(
            this.queryText(request, "page"),
            this.queryText(request, "pageSize"),
        );
        const filter: ProcessRunFilter = {
            processId: this.queryText(request, "processId"),
            status,
            search: query === "" ? undefined : query,
            limit: input.pageSize,
        };
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const listData: RunListData = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.listDataOf(entityManager, filter, input),
        );
        const model: RunListModel = {
            statuses: pageFormatModule.optionsFor(
                ["queued", "running", "success", "failure"].map((value) => ({
                    value,
                    label: value,
                })),
                status,
            ),
            runs: listData.runs,
            query,
            pagination: listData.pagination,
        };

        this.send(
            response,
            "process-runs",
            {
                title: "Process runs",
                section: "process-runs",
                isLive: listData.runs.some((run) => run.status === "queued" || run.status === "running"),
            },
            model,
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // counts and reads one page, then builds links that retain the filters and search text
    private async listDataOf(
        entityManager: EntityManager,
        filter: ProcessRunFilter,
        input: PaginationInput,
    ): Promise<RunListData> {
        const totalCount: number = await ProcessRun.countRecent(entityManager, filter);
        const window: PaginationWindow = paginationModule.paginationWindowOf(input, totalCount);
        filter.limit = window.pageSize;
        filter.offset = window.offset;
        const processRuns: ProcessRun[] = await ProcessRun.listRecent(entityManager, filter);
        const runs: RunRowView[] = processRuns.map((run) => ({
            runId: run.runId,
            status: run.status,
            processName: run.processName,
            source: run.source,
            started: pageFormatModule.formatTime(run.startedAt),
            took: pageFormatModule.formatDuration(run.startedAt, run.endedAt),
        }));
        const filters: URLSearchParams = paginationModule.paginationParametersOf({
            processId: filter.processId,
            status: filter.status,
            q: filter.search,
        });
        const pagination: PaginationView = paginationModule.paginationViewOf(window, "/process-runs", filters);
        const result: RunListData = {
            runs,
            pagination,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{runId}: one process run with its steps, or the page for something not found
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const runId: string = String(request.params.runId);
        const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
        const foundRun: RunWithSteps | null = await requestEntityManager.transactional(
            (entityManager: EntityManager) => this.runWithStepsOf(entityManager, runId),
        );

        if (foundRun === null) {
            this.notFound(response, "process run");
        }
        else {
            const run: ProcessRun = foundRun.run;
            const stepRuns: StepRun[] = foundRun.steps;
            const model: RunModel = {
                run: runViewsModule.describeRun(run),
                steps: await runViewsModule.describeSteps(run, stepRuns),
            };

            this.send(
                response,
                "process-run",
                {
                    title: run.processName,
                    section: "process-runs",
                    isLive: run.status === "queued" || run.status === "running",
                },
                model,
            );
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the run with its steps, read in the transaction of the request; null for an id that no run has
    private async runWithStepsOf(entityManager: EntityManager, runId: string): Promise<RunWithSteps | null> {
        let result: RunWithSteps | null = null;
        const run: ProcessRun | null = await ProcessRun.findById(entityManager, runId);

        if (run !== null) {
            result = {
                run,
                steps: await StepRun.listByRun(entityManager, run.runId),
            };
        }

        return result;
    }
}
