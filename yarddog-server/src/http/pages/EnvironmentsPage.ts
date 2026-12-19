import type * as express from "express";
import type { ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import { PageResource } from "@quantgebra/yarddog-server/http/pages/PageResource.ts";
import type { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";

// =====================================================================================================================
// a target of an environment as the page shows it: its id for linking when loaded, and its name
type EnvironmentTargetView = {
    id: string | null;
    name: string;
};

// =====================================================================================================================
// an environment as the page shows it: its targets by name, and nothing about its variables, whose values may be
// secrets
type EnvironmentView = {
    name: string;
    isBroken: boolean;
    problem: string | null;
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
                isBroken: false,
                problem: null,
                targets: environment.targets.map((target) => ({
                    id: target.id,
                    name: target.name,
                })),
                origin: this.deployServer.originOf(this.deployServer.environments.sources.fileOf(environment.id)),
            }),
        );
        const loadedTargets: TargetRegistry = this.deployServer.automationServer.targets;

        for (const brokenEnv of this.deployServer.liveConfiguration.broken.environments) {
            environments.push(this.brokenViewOf(brokenEnv, loadedTargets));
        }

        environments.sort((left, right) => left.name.localeCompare(right.name));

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

    // -----------------------------------------------------------------------------------------------------------------
    private brokenViewOf(brokenEnv: BrokenEnvironment, loadedTargets: TargetRegistry): EnvironmentView {
        const targets: EnvironmentTargetView[] = [];

        for (const targetName of brokenEnv.targetNames) {
            let targetId: string | null = null;

            if (loadedTargets.hasByName(targetName)) {
                targetId = loadedTargets.getByName(targetName).id;
            }

            targets.push({
                id: targetId,
                name: targetName,
            });
        }

        return {
            name: brokenEnv.name,
            isBroken: true,
            problem: brokenEnv.problem,
            targets,
            origin: this.deployServer.originOf(brokenEnv.file),
        };
    }
}
