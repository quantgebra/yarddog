import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { ApiResource } from "./ApiResource.js";
import type { EntityReadmeResponse } from "./ApiResource.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";

// =====================================================================================================================
// the tags that decide which targets a step runs on, as the api shows them
type ProcessTargetsResponse = {
    allOf: string[];
    anyOf: string[];
    noneOf: string[];
};

// =====================================================================================================================
// a step of a process as the api shows it: its name and the tags that select the targets it runs on, and nothing about
// the command it runs or the files it uses
type ProcessStepResponse = {
    name: string;
    targets: ProcessTargetsResponse;
};

// =====================================================================================================================
// a project that uses a process as the api shows it: which project, and the role the process has in it
type ProcessProjectResponse = {
    id: string;
    name: string;
    role: string;
};

// =====================================================================================================================
// what the api says about one process: which one, its steps in the order they run, and the projects that use it, none
// for a process that belongs to no project
export type ProcessResponse = {
    id: string;
    name: string;
    steps: ProcessStepResponse[];
    projects: ProcessProjectResponse[];
    origin: ConfigSource | null;
    readme: EntityReadmeResponse | null;
};

// =====================================================================================================================
// the response to a request for the list of processes, an object around the list so that more can be added beside it
export type ProcessListResponse = {
    processes: ProcessResponse[];
};

// =====================================================================================================================
// the processes under /api/processes, which tell what can be run: GET / lists every process sorted by name, and
// GET /{id} shows one, or answers 404 for an id that no process has
export class ProcessesResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/processes";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get("/:processId", (request: express.Request, response: express.Response) => {
            this.show(request, response);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every process in the configuration, sorted by name, with its step target filters and referencing projects
    public listProcesses(): ProcessListResponse {
        const processes: Process<Release>[] = this.deployServer.automationServer.processes.all();

        return {
            processes: processes.map((process) => this.describeProcess(process)),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every process, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listProcesses());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a process that the api shows
    private describeProcess(process: Process<Release>): ProcessResponse {
        return {
            id: process.id,
            name: process.name,
            origin: this.deployServer.originOf(this.deployServer.automationServer.processes.sources.fileOf(process.id)),
            readme: this.readmeResponseOf(process.readme),
            steps: process.steps.map((step) => ({
                name: step.name,
                targets: {
                    allOf: [...step.targetFilter.allOf],
                    anyOf: [...step.targetFilter.anyOf],
                    noneOf: [...step.targetFilter.noneOf],
                },
            })),
            projects: this.projectsUsing(process),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects that name the process, each with the role it has there
    private projectsUsing(process: Process<Release>): ProcessProjectResponse[] {
        const result: ProcessProjectResponse[] = [];

        this.deployServer.projects.all().forEach((project: Project<Release>) => {
            for (const [role, projectProcess] of project.processes) {
                if (projectProcess.id === process.id) {
                    result.push({
                        id: project.id,
                        name: project.name,
                        role,
                    });
                }
            }
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{processId}: one process, or 404 for an id that no process has
    private show(request: express.Request, response: express.Response): void {
        const processId: string = String(request.params.processId);

        if (this.deployServer.automationServer.processes.hasById(processId)) {
            const body: ProcessResponse =
                this.describeProcess(this.deployServer.automationServer.processes.getById(processId));

            response.json(body);
        }
        else {
            ApiResource.notFound(response);
        }
    }
}
