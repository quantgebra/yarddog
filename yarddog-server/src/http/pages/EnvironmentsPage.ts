import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";

// =====================================================================================================================
// a target of an environment as the page shows it: its id for linking and its name
type EnvironmentTargetView = {
    id: string;
    name: string;
};

// =====================================================================================================================
// an environment as the page shows it: its targets by name, and nothing about its variables, whose values may be
// secrets
type EnvironmentView = {
    name: string;
    targets: EnvironmentTargetView[];
    origin: ConfigSource | null;
};

// =====================================================================================================================
// the environments under /environments, which tell where projects are deployed
export class EnvironmentsPage extends PageResource {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // where the pages are mounted
    public readonly path: string = "/environments";

    // -----------------------------------------------------------------------------------------------------------------
    protected routes(router: express.Router): void {
        router.get("/", (request: express.Request, response: express.Response) => this.list(request, response));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every environment, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        const environments: EnvironmentView[] = this.deployServer.environments.all().map(
            (environment: Environment) => ({
                name: environment.name,
                targets: environment.targets.map((target) => ({
                    id: target.id,
                    name: target.name,
                })),
                origin: this.deployServer.originOf(this.deployServer.environments.sources.fileOf(environment.id)),
            }),
        );

        this.send(
            response,
            "environments",
            {
                title: "Environments",
                section: "environments",
                isLive: false,
            },
            { environments },
        );
    }
}
