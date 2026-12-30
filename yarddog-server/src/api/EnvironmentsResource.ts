import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import { ApiResource } from "./ApiResource.js";
import type { EntityReadmeResponse } from "./ApiResource.js";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";

// =====================================================================================================================
// a reference to a target as the api shows it inside an environment: its id and its name, and nothing about how to
// reach the machine
type EnvironmentTargetResponse = {
    id: string;
    name: string;
};

// =====================================================================================================================
// what the api says about one environment: which one, and the targets in it. The
// variables that the environment gives to the steps are not part of it, since a value may be a secret.
export type EnvironmentResponse = {
    id: string;
    name: string;
    targets: EnvironmentTargetResponse[];
    origin: ConfigSource | null;
    readme: EntityReadmeResponse | null;
};

// =====================================================================================================================
// the response to a request for the list of environments, an object around the list so that more can be added beside it
export type EnvironmentListResponse = {
    environments: EnvironmentResponse[];
};

// =====================================================================================================================
// the environments under /api/environments, which tell where projects can be deployed: GET / lists every environment
// sorted by name, and GET /{id} shows one, or answers 404 for an id that no environment has
export class EnvironmentsResource extends ApiResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the resource is mounted
    public readonly path: string = "/api/environments";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
        router.get("/:environmentId", (request: express.Request, response: express.Response) => {
            this.show(request, response);
        });
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every environment in the configuration, without its variables
    public listEnvironments(): EnvironmentListResponse {
        const environments: Environment[] = this.deployServer.environments.all();

        return {
            environments: environments.map((environment) => this.describeEnvironment(environment)),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every environment, in promotion order
    private list(_request: express.Request, response: express.Response): void {
        response.json(this.listEnvironments());
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the fields of an environment that the api shows
    private describeEnvironment(environment: Environment): EnvironmentResponse {
        return {
            id: environment.id,
            name: environment.name,
            origin: this.deployServer.originOf(this.deployServer.environments.sources.fileOf(environment.id)),
            readme: this.readmeResponseOf(environment.readme),
            targets: environment.targets.map((target: Target) => ({
                id: target.id,
                name: target.name,
            })),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{environmentId}: one environment, or 404 for an id that no environment has
    private show(request: express.Request, response: express.Response): void {
        const environmentId: string = String(request.params.environmentId);

        if (this.deployServer.environments.hasById(environmentId)) {
            const environment: Environment = this.deployServer.environments.getById(environmentId);
            const body: EnvironmentResponse = this.describeEnvironment(environment);

            response.json(body);
        }
        else {
            ApiResource.notFound(response);
        }
    }
}
