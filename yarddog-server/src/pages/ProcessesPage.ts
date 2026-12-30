import type * as express from "express";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { Step } from "@quantgebra/workdog-config/automation/step.js";
import type { TargetFilter } from "@quantgebra/workdog-config/targets/target-filter.js";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { PageResource } from "../ui/PageResource.js";
import type { EntityReadmeView } from "../ui/PageResource.js";

// =====================================================================================================================
// a step of a process as the page shows it, with the targets it runs on in words
type StepView = {
    number: number;
    name: string;
    targetNames: string;
};

// =====================================================================================================================
// a project that uses a process, with the role the process has in it
type UserView = {
    id: string;
    name: string;
    role: string;
};

// =====================================================================================================================
// a process as the page shows it
type ProcessView = {
    id: string | null;
    name: string;
    isBroken: boolean;
    problem: string | null;
    stepCount: number;
    origin: ConfigSource | null;
    readme: EntityReadmeView | null;
    users: UserView[];
    steps: StepView[];
};

// =====================================================================================================================
// the processes under /processes, which tell the steps that are run and the targets each step runs on
export class ProcessesPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // a target filter in words: what a target must have, have one of, and not have
    private static describeFilter(filter: TargetFilter): string {
        const parts: string[] = [];

        if (filter.allOf.length > 0) {
            parts.push(`have all of ${filter.allOf.join(", ")}`);
        }

        if (filter.anyOf.length > 0) {
            parts.push(`have any of ${filter.anyOf.join(", ")}`);
        }

        if (filter.noneOf.length > 0) {
            parts.push(`have none of ${filter.noneOf.join(", ")}`);
        }

        if (parts.length === 0) {
            parts.push("any (every target of the environment)");
        }

        return parts.join("; ");
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/processes";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every process, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        const processes: ProcessView[] = this.deployServer.automationServer.processes.all().map(
            (process: Process<Release>) => ({
                id: process.id,
                name: process.name,
                isBroken: false,
                problem: null,
                stepCount: process.steps.length,
                origin: this.deployServer.originOf(
                    this.deployServer.automationServer.processes.sources.fileOf(process.id),
                ),
                readme: this.readmeViewOf(process.readme),
                users: this.usersOf(process),
                steps: process.steps.map((step: Step<Release>, index: number) => ({
                    number: index + 1,
                    name: step.name,
                    targetNames: ProcessesPage.describeFilter(step.targetFilter),
                })),
            }),
        );

        for (const brokenProcess of this.deployServer.liveConfiguration.broken.processes) {
            processes.push({
                id: brokenProcess.id,
                name: brokenProcess.name,
                isBroken: true,
                problem: brokenProcess.problem,
                stepCount: brokenProcess.stepCount,
                origin: this.deployServer.originOf(brokenProcess.file),
                readme: null,
                users: [],
                steps: [],
            });
        }

        processes.sort((left, right) => left.name.localeCompare(right.name));

        this.send(
            response,
            "processes",
            {
                title: "Processes",
                section: "processes",
                isLive: false,
            },
            { processes },
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects that name the process, each with the role it has there
    private usersOf(process: Process<Release>): UserView[] {
        const result: UserView[] = [];

        for (const project of this.deployServer.projects.all()) {
            for (const [role, projectProcess] of project.processes) {
                if (projectProcess.id === process.id) {
                    result.push({
                        id: project.id,
                        name: project.name,
                        role,
                    });
                }
            }
        }

        return result;
    }
}
