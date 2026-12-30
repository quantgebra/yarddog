import type { EntityManager } from "@mikro-orm/core";
import type * as express from "express";
import * as requestEntityManagersModule from "@quantgebra/barnowl-http/RequestEntityManagers.js";
import type { VariableValue } from "@quantgebra/workdog-config/execution/variables.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import type { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import type { RunStatus } from "@quantgebra/workdog-runtime/records/run-status.js";
import type { Environment } from "@quantgebra/yarddog-config/environments/Environment.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/environments/EnvironmentReader.ts";
import type { ConfigSource } from "@quantgebra/yarddog-config/loading/ConfigRepositories.ts";
import type { Project } from "@quantgebra/yarddog-config/projects/Project.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import { DeploymentRecord } from "@quantgebra/yarddog-runtime/records/DeploymentRecord.ts";
import { ReleaseRecord } from "@quantgebra/yarddog-runtime/records/ReleaseRecord.ts";
import type { CredentialService } from "../credentials/CredentialService.js";
import * as pageFormatModule from "../ui/PageFormat.js";
import type { TimeView } from "../ui/PageFormat.js";
import { PageResource } from "../ui/PageResource.js";
import type { EntityReadmeView } from "../ui/PageResource.js";

// =====================================================================================================================
// how many recent deployments the detail page of an environment shows
const LISTED_ENVIRONMENT_DEPLOYMENT_COUNT: number = 10;

// =====================================================================================================================
// a target of an environment as the list page shows it: its id for linking when loaded, and its name
type EnvironmentTargetView = {
    id: string | null;
    name: string;
};

// =====================================================================================================================
// an environment as the list page shows it: its targets by name, and nothing about its variables, whose values may be
// secrets
type EnvironmentView = {
    id: string | null;
    name: string;
    isBroken: boolean;
    problem: string | null;
    targets: EnvironmentTargetView[];
    origin: ConfigSource | null;
};

// =====================================================================================================================
// a member target as the detail page of an environment shows it
type EnvironmentTargetDetailView = {
    id: string;
    name: string;
    type: string;
    tags: string[];
    workDirectory: string;
};

// =====================================================================================================================
// a declared environment variable's name, source kind, and secret readiness without exposing literal or secret values
type EnvironmentVariableView = {
    name: string;
    isSecret: boolean;
    secretName: string | null;
    isSecretReady: boolean;
    isSecretWrongKind: boolean;
    isSecretMissing: boolean;
    canAddSecret: boolean;
};

// =====================================================================================================================
// a project that maps one of its pipeline stages to this environment
type EnvironmentProjectStageView = {
    projectId: string;
    projectName: string;
    pipelineName: string;
    stageName: string;
};

// =====================================================================================================================
// one recent deployment to this environment
type EnvironmentDeploymentView = {
    id: string;
    status: RunStatus;
    projectId: string | null;
    projectName: string;
    version: string;
    stage: string;
    requested: TimeView | null;
    took: string;
};

// =====================================================================================================================
// what the detail page of one environment (/environments/:environmentId) is shown with
type EnvironmentDetailModel = {
    id: string;
    name: string;
    origin: ConfigSource | null;
    readme: EntityReadmeView | null;
    isReadmeSelected: boolean;
    targets: EnvironmentTargetDetailView[];
    targetCount: number;
    variables: EnvironmentVariableView[];
    variableCount: number;
    hasSecrets: boolean;
    areAllSecretsReady: boolean;
    projectStages: EnvironmentProjectStageView[];
    deployments: EnvironmentDeploymentView[];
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
        router.get("/:environmentId", this.createRequestHandler((request, response) => this.show(request, response)));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /: every environment, sorted by name
    private list(_request: express.Request, response: express.Response): void {
        const environments: EnvironmentView[] = this.deployServer.environments.all().map(
            (environment: Environment) => ({
                id: environment.id,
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
            id: brokenEnv.id,
            name: brokenEnv.name,
            isBroken: true,
            problem: brokenEnv.problem,
            targets,
            origin: this.deployServer.originOf(brokenEnv.file),
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // GET /{environmentId}: one environment with its member targets, secret readiness, referencing projects, recent
    // deployments, and optional README runbook
    private async show(request: express.Request, response: express.Response): Promise<void> {
        const environmentId: string = String(request.params.environmentId);

        if (this.deployServer.environments.hasById(environmentId)) {
            const environment: Environment = this.deployServer.environments.getById(environmentId);
            const isAdministrator: boolean = this.userMenu(response)?.isAdministrator === true;
            const isReadmeSelected: boolean = this.isReadmeTabSelected(request, environment.readme !== null);
            const requestEntityManager: EntityManager = requestEntityManagersModule.entityManagerOf(response);
            const deployments: EnvironmentDeploymentView[] = await requestEntityManager.transactional(
                (entityManager: EntityManager) => this.recentDeploymentsOf(entityManager, environment),
            );
            const variables: EnvironmentVariableView[] = this.variablesOf(environment, isAdministrator);
            const secretVariables: EnvironmentVariableView[] = variables.filter((item) => item.isSecret);
            const hasSecrets: boolean = secretVariables.length > 0;
            const areAllSecretsReady: boolean = secretVariables.every((item) => item.isSecretReady);
            const targets: EnvironmentTargetDetailView[] = environment.targets.map((target: Target) => ({
                id: target.id,
                name: target.name,
                type: target.type,
                tags: [...target.tags],
                workDirectory: target.workDirectory,
            }));
            const model: EnvironmentDetailModel = {
                id: environment.id,
                name: environment.name,
                origin: this.deployServer.originOf(this.deployServer.environments.sources.fileOf(environment.id)),
                readme: this.readmeViewOf(environment.readme),
                isReadmeSelected,
                targets,
                targetCount: targets.length,
                variables,
                variableCount: variables.length,
                hasSecrets,
                areAllSecretsReady,
                projectStages: this.projectStagesOf(environment),
                deployments,
            };
            const isLive: boolean = deployments.some(
                (item) => item.status === "queued" || item.status === "running",
            );

            this.send(
                response,
                "environment",
                {
                    title: environment.name,
                    section: "environments",
                    isLive,
                },
                model,
            );
        }
        else {
            this.notFound(response, "environment");
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists the most recent deployments targeting the environment
    private async recentDeploymentsOf(
        entityManager: EntityManager,
        environment: Environment,
    ): Promise<EnvironmentDeploymentView[]> {
        const recentRecords: DeploymentRecord[] = await DeploymentRecord.listRecent(
            entityManager,
            {
                projectId: undefined,
                environmentId: environment.id,
                status: undefined,
                limit: LISTED_ENVIRONMENT_DEPLOYMENT_COUNT,
            },
        );
        const releaseIds: string[] = recentRecords.map((item) => item.releaseId);
        const releasesById: Map<string, ReleaseRecord> = await ReleaseRecord.listByIds(entityManager, releaseIds);
        const result: EnvironmentDeploymentView[] = recentRecords.map((deployment: DeploymentRecord) => {
            const releaseRecord: ReleaseRecord | undefined = releasesById.get(deployment.releaseId);
            const fallbackProjectName: string = deployment.projectName || (releaseRecord?.projectName ?? "");
            const projectName: string = this.deployServer.projectNameOf(deployment.projectId, fallbackProjectName)
                ?? deployment.projectId;
            let projectId: string | null = null;

            if (this.deployServer.projects.has(deployment.projectId)) {
                projectId = deployment.projectId;
            }

            let version: string = deployment.id;

            if (releaseRecord !== undefined) {
                version = releaseRecord.version;
            }

            return {
                id: deployment.id,
                status: deployment.status,
                projectId,
                projectName,
                version,
                stage: deployment.stage,
                requested: pageFormatModule.formatTime(deployment.requestedAt),
                took: pageFormatModule.formatDuration(deployment.startedAt, deployment.endedAt),
            };
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // summarizes each variable key and secret readiness on the environment without exposing literal or secret values
    private variablesOf(environment: Environment, isAdministrator: boolean): EnvironmentVariableView[] {
        const result: EnvironmentVariableView[] = [];
        const credentialService: CredentialService | null = this.deployServer.credentialService;
        const variableEntries: [string, VariableValue][] = Object.entries(environment.variables).sort(
            ([leftName], [rightName]) => leftName.localeCompare(rightName),
        );

        for (const [variableName, variableValue] of variableEntries) {
            if (typeof variableValue === "string") {
                result.push({
                    name: variableName,
                    isSecret: false,
                    secretName: null,
                    isSecretReady: false,
                    isSecretWrongKind: false,
                    isSecretMissing: false,
                    canAddSecret: false,
                });
            }
            else {
                const secretName: string = variableValue.secret;
                let status: "ready" | "wrong_kind" | "missing" = "ready";

                if (credentialService !== null) {
                    status = credentialService.secretValueStatus(secretName);
                }

                const isSecretReady: boolean = status === "ready";
                const isSecretWrongKind: boolean = status === "wrong_kind";
                const isSecretMissing: boolean = status === "missing";

                result.push({
                    name: variableName,
                    isSecret: true,
                    secretName,
                    isSecretReady,
                    isSecretWrongKind,
                    isSecretMissing,
                    canAddSecret: isAdministrator && credentialService !== null && !isSecretReady,
                });
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // lists every loaded project that maps one of its pipeline stages to this environment
    private projectStagesOf(environment: Environment): EnvironmentProjectStageView[] {
        const result: EnvironmentProjectStageView[] = [];
        const loadedProjects: Project<Release>[] = this.deployServer.projects.all();

        for (const project of loadedProjects) {
            if (project.hasEnvironment(environment.id)) {
                result.push({
                    projectId: project.id,
                    projectName: project.name,
                    pipelineName: project.pipeline.name,
                    stageName: project.stageOf(environment.id),
                });
            }
        }

        return result;
    }
}
