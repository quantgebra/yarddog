import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { ApiResource } from "./ApiResource.js";
import type { EntityReadmeResponse } from "./ApiResource.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";

// =====================================================================================================================
// what the api says about one target. It names the fields on purpose: nothing about how to reach the machine, such as
// the user or host of an ssh target, is part of it.
export type TargetResponse = {
    id: string;
    name: string;
    type: string;
    workDirectory: string;
    tags: string[];
    origin: ConfigSource | null;
    readme: EntityReadmeResponse | null;
};

// =====================================================================================================================
// the response to a request for the list of targets, an object around the list so that more can be added beside it
export type TargetListResponse = {
    targets: TargetResponse[];
};

// =====================================================================================================================
// the targets under /api/targets, which tell what the deploy server can run commands on: GET / lists every target,
// sorted by name
export class TargetsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/targets";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every target in the configuration, sorted by name, without connection details
    public listTargets(): TargetListResponse {
        return {
            targets: this.deployServer.automationServer.targets.all().map((target) => this.describeTarget(target)),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every target, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listTargets());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of a target that the api shows
    private describeTarget(target: Target): TargetResponse {
        return {
            id: target.id,
            name: target.name,
            origin: this.deployServer.originOf(this.deployServer.automationServer.targets.sources.fileOf(target.id)),
            readme: this.readmeResponseOf(target.readme),
            type: target.type,
            workDirectory: target.workDirectory,
            tags: [...target.tags],
        };
    }
}
