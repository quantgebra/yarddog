import * as z from "zod";
import * as path from "node:path";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { ProcessRegistry } from "@quantgebra/workdog-config/automation/process-registry.js";
import * as entityReadmeModule from "@quantgebra/workdog-config/loading/entity-readme.js";
import { OptionalReadmePathJsonSchema } from "@quantgebra/workdog-config/loading/entity-readme.js";
import type { EntityReadme } from "@quantgebra/workdog-config/loading/entity-readme.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import * as readJsonFileModule from "@quantgebra/workdog-config/utils/read-json-file.js";
import * as requiredStringModule from "@quantgebra/workdog-config/utils/required-string.js";
import { Package, PackageJsonSchema } from "../packages/Package.js";
import type { Environment } from "../environments/Environment.js";
import type { EnvironmentRegistry } from "../environments/EnvironmentRegistry.js";
import type { PackageRepositoryRegistry } from "../packages/PackageRepositoryRegistry.js";
import type { Pipeline } from "../pipelines/Pipeline.js";
import type { PipelineRegistry } from "../pipelines/PipelineRegistry.js";

// =====================================================================================================================
// a safe package alias key in a project file, also used as a single subfolder name under local-artifact/
export const PACKAGE_ALIAS_REGEXP: RegExp = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

const PackageAliasJsonSchema: z.ZodString = z.string().trim().regex(
    PACKAGE_ALIAS_REGEXP,
    "letters, digits, '.', '_' and '-', starting with a letter or digit (up to 63 characters)",
);

// =====================================================================================================================
// the packages of a project: each under a logical name, such as "app" or "database", which steps use to say which
// package they work with, so that the processes can be shared by projects whose packages are named differently. A
// project has at least one package.
const PackagesRecordJsonSchema = z.record(PackageAliasJsonSchema, PackageJsonSchema);
const PackagesJsonSchema = PackagesRecordJsonSchema.refine(
    (packages) => Object.keys(packages).length > 0,
    "a project needs at least one package",
);

// =====================================================================================================================
// a project file: the project's id, its name, its packages, each under the logical name that the project and its steps
// use for it and naming the package repository it is in, and the processes that act on it, each named by the role it
// has in the project and the name of the process (a role such as "deploy" is the same in every project, and a process
// name is unique in the whole configuration), the pipeline that its releases go through, and which of its environments
// is each stage of that pipeline. The package repositories, the environments and the pipelines are global, so a project
// only names them.
export const ProjectJsonSchema = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1),
    readme: OptionalReadmePathJsonSchema,
    packages: PackagesJsonSchema,
    processes: z.record(z.string().trim().min(1), z.string().trim().min(1)),
    pipeline: z.string().trim().min(1),
    stages: z.record(z.string().trim().min(1), z.string().trim().min(1)),
});

export type ProjectJsonType = z.infer<typeof ProjectJsonSchema>;

// =====================================================================================================================
// something that can be deployed: its package, and the named processes that act on it. The processes run against a
// subject that config does not know; the runtime decides what it is, which keeps config independent of the runtime.
export class Project<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the role of the process that deploys a release
    public static readonly DEPLOY_ROLE: string = "deploy";

    // -----------------------------------------------------------------------------------------------------------------
    // reads a project from its project file, finding the package repository of each of its packages among the given
    // package repositories, the processes that it names among the given processes, its pipeline among the given
    // pipelines and the environments of its stages among the given environments
    public static async read<TSubject>(
        processes: ProcessRegistry<TSubject>,
        packageRepositories: PackageRepositoryRegistry,
        environments: EnvironmentRegistry,
        pipelines: PipelineRegistry,
        projectPathValue: string,
        repositoryRootDirectory: string | null = null,
    ): Promise<Project<TSubject>> {
        const projectPath: string = path.resolve(projectPathValue);
        const projectJson: ProjectJsonType = await readJsonFileModule.readJsonFile(
            projectPath,
            ProjectJsonSchema,
        );
        const readme: EntityReadme | null = await entityReadmeModule.resolveEntityReadme(
            projectPath,
            "project",
            projectJson.readme,
            repositoryRootDirectory,
        );
        const packages: Map<string, Package> = Project.findPackages(projectJson, packageRepositories);

        if (!pipelines.hasByName(projectJson.pipeline)) {
            throw new ConfigError(
                "missing",
                `Project "${projectJson.name}" names the pipeline "${projectJson.pipeline}", but there is no such `
                + `pipeline. Known pipelines: ${pipelines.describeNames()}.`,
            );
        }

        const pipeline: Pipeline = pipelines.getByName(projectJson.pipeline);
        const projectProcesses: Map<string, Process<TSubject>> = Project.findProcesses(projectJson, processes);

        Project.checkPackageReferences(projectJson, packages, projectProcesses);

        const result: Project<TSubject> = new Project(
            requiredStringModule.requiredString(projectJson.id, "project id"),
            requiredStringModule.requiredString(projectJson.name, "project name"),
            projectPath,
            packages,
            projectProcesses,
            pipeline,
            Project.findStages(projectJson, pipeline, environments),
            readme,
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the package repository of each package of a project among the given package repositories, so that a name
    // that no package repository has is a problem of reading the project
    private static findPackages(
        projectJson: ProjectJsonType,
        packageRepositories: PackageRepositoryRegistry,
    ): Map<string, Package> {
        const result: Map<string, Package> = new Map();

        for (const [alias, packageJson] of Object.entries(projectJson.packages)) {
            result.set(alias, Package.read(packageJson, packageRepositories));
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the process that a project names for each of its roles. The processes are looked up by name here, when the
    // project is read, and not later when they are needed, so a name that no process has is a problem of reading the
    // project. A project must name a process for the deploy role.
    private static findProcesses<TSubject>(
        projectJson: ProjectJsonType,
        processes: ProcessRegistry<TSubject>,
    ): Map<string, Process<TSubject>> {
        const result: Map<string, Process<TSubject>> = new Map();

        for (const [role, processName] of Object.entries(projectJson.processes)) {
            if (!processes.hasByName(processName)) {
                throw new ConfigError(
                    "missing",
                    `Project "${projectJson.name}" names the process "${processName}" for the role "${role}", `
                    + `but there is no such process. Known processes: ${processes.describeNames()}.`,
                );
            }

            result.set(role, processes.getByName(processName));
        }

        if (!result.has(Project.DEPLOY_ROLE)) {
            throw new ConfigError(
                "missing",
                `Project "${projectJson.name}" names no process for the role "${Project.DEPLOY_ROLE}", `
                + "which every project needs.",
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // checks that every package that a step of the project's processes uses is one that the project declares
    private static checkPackageReferences<TSubject>(
        projectJson: ProjectJsonType,
        packages: Map<string, Package>,
        processes: Map<string, Process<TSubject>>,
    ): void {
        for (const process of processes.values()) {
            for (const step of process.steps) {
                for (const alias of step.packageAliases()) {
                    if (!packages.has(alias)) {
                        throw new ConfigError(
                            "invalid",
                            `Project "${projectJson.name}": the step "${step.name}" of the process "${process.name}" `
                            + `uses the package "${alias}", which the project does not declare. Its packages are: `
                            + `${[...packages.keys()].join(", ")}.`,
                        );
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the environment that a project names for each stage of its pipeline. Every stage needs an environment, a
    // name that is not a stage of the pipeline is an error, and an environment can be only one stage, since the stage
    // of a deployment is told from its environment.
    private static findStages(
        projectJson: ProjectJsonType,
        pipeline: Pipeline,
        environments: EnvironmentRegistry,
    ): Map<string, Environment> {
        const result: Map<string, Environment> = new Map();
        const stageOfEnvironment: Map<string, string> = new Map();

        for (const [stage, environmentName] of Object.entries(projectJson.stages)) {
            if (!pipeline.hasStage(stage)) {
                throw new ConfigError(
                    "missing",
                    `Project "${projectJson.name}" maps the stage "${stage}", which the pipeline "${pipeline.name}" `
                    + `does not have. Its stages are: ${pipeline.stageNames().join(", ")}.`,
                );
            }

            if (!environments.hasByName(environmentName)) {
                throw new ConfigError(
                    "missing",
                    `Project "${projectJson.name}" names the environment "${environmentName}" for the stage `
                    + `"${stage}", but there is no such environment. Known environments: `
                    + `${environments.describeNames()}.`,
                );
            }

            const otherStageName: string | undefined = stageOfEnvironment.get(environmentName);

            if (otherStageName !== undefined) {
                throw new ConfigError(
                    "conflict",
                    `Project "${projectJson.name}" names the environment "${environmentName}" for both the stage `
                    + `"${otherStageName}" and the stage "${stage}".`,
                );
            }

            stageOfEnvironment.set(environmentName, stage);
            result.set(stage, environments.getByName(environmentName));
        }

        for (const stage of pipeline.stageNames()) {
            if (!result.has(stage)) {
                throw new ConfigError(
                    "missing",
                    `Project "${projectJson.name}" names no environment for the stage "${stage}" of the pipeline `
                    + `"${pipeline.name}", which every stage needs.`,
                );
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier that never changes, so renaming the project does not lose its history
    public id: string;
    // the id of the config repository whose files the project was read from, null when it is not known
    public repositoryId: string | null = null;
    // human-readable name, unique among projects
    public name: string;
    // absolute path of the project file the project was read from
    public path: string;
    // the packages that the project deploys, by the logical name that the project and its steps use for each, in the
    // order of the file; a release has a version of each
    public packages: Map<string, Package>;
    // the processes by role, found by name when the project was read; a process may be named by several projects
    public processes: Map<string, Process<TSubject>>;
    // the pipeline that releases of the project go through, found by name when the project was read
    public pipeline: Pipeline;
    // the environment of each stage of the pipeline, found by name when the project was read
    public stages: Map<string, Environment>;
    // optional attached Markdown runbook/documentation read from <stem>.project.md or an explicit "readme" path
    public readonly readme: EntityReadme | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        id: string,
        name: string,
        path: string,
        packages: Map<string, Package>,
        processes: Map<string, Process<TSubject>>,
        pipeline: Pipeline,
        stages: Map<string, Environment>,
        readme: EntityReadme | null = null,
    ) {
        this.id = id;
        this.name = name;
        this.path = path;
        this.packages = packages;
        this.processes = processes;
        this.pipeline = pipeline;
        this.stages = stages;
        this.readme = readme;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the logical name of the project's first package, whose version is the default version of a release
    public primaryPackageAlias(): string {
        const result: string | undefined = this.packages.keys().next().value;

        if (result === undefined) {
            throw new ConfigError("invalid", `Project ${this.id} has no package.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package that the project calls by the logical name
    public packageOf(alias: string): Package {
        const result: Package | undefined = this.packages.get(alias);

        if (result === undefined) {
            const knownAliases: string = [...this.packages.keys()].join(", ");

            throw new ConfigError(
                "missing",
                `Project "${this.name}" has no package "${alias}". Its packages are: ${knownAliases}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environments the project can be deployed to, which are those of its stages, in the order of the pipeline
    public environments(): Environment[] {
        return this.pipeline.stageNames().map((stage) => this.environmentOf(stage));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environment of a stage of the pipeline
    public environmentOf(stage: string): Environment {
        const result: Environment | undefined = this.stages.get(stage);

        if (result === undefined) {
            throw new ConfigError("missing", `Project ${this.id} has no environment for the stage "${stage}".`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the environment is one of the project's stages
    public hasEnvironment(environmentId: string): boolean {
        return this.environments().some((environment) => environment.id === environmentId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the stage that an environment is for this project; an environment that is none of its stages fails
    public stageOf(environmentId: string): string {
        const result: string | undefined = this.pipeline.stageNames()
            .find((name) => this.environmentOf(name).id === environmentId);

        if (result === undefined) {
            throw new ConfigError("missing", `The environment ${environmentId} is not a stage of project ${this.id}.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the process that deploys a release: its steps run for every deployment, and its filter selects the targets
    public deployProcess(): Process<TSubject> {
        const result: Process<TSubject> | undefined = this.processes.get(Project.DEPLOY_ROLE);

        if (result === undefined) {
            throw new ConfigError("missing", `Project ${this.id} has no "${Project.DEPLOY_ROLE}" process.`);
        }

        return result;
    }
}
