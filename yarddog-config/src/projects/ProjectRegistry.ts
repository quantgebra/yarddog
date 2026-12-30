import * as path from "node:path";
import type { ProcessRegistry } from "@quantgebra/workdog-config/automation/process-registry.js";
import * as checkIdentitiesModule from "@quantgebra/workdog-config/utils/check-identities.js";
import type {
    IdentifiedEntry,
    IdentifiedItem,
    IdentityPartition,
} from "@quantgebra/workdog-config/utils/check-identities.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import { ConfigSources } from "@quantgebra/workdog-config/loading/config-sources.js";
import * as inspectBrokenFileModule from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import type {
    BrokenFileSummary,
    BrokenStageSummary,
} from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import type { EnvironmentRegistry } from "../environments/EnvironmentRegistry.js";
import type { PackageRepositoryRegistry } from "../packages/PackageRepositoryRegistry.js";
import type { Pipeline } from "../pipelines/Pipeline.js";
import type { PipelineRegistry } from "../pipelines/PipelineRegistry.js";
import { Project } from "./Project.js";

// =====================================================================================================================
// a project file that failed validation or referenced an invalid/missing dependency, kept so the UI can show it
export type BrokenProject = {
    id: string | null;
    repositoryId: string | null;
    name: string;
    file: string;
    pipelineName: string | null;
    packageDescriptions: string[];
    stages: BrokenStageSummary[];
    problem: string;
};

// =====================================================================================================================
// the valid projects alongside any broken project definitions and their error messages
export type ProjectRegistryReading<TSubject> = {
    registry: ProjectRegistry<TSubject>;
    broken: BrokenProject[];
    problems: string[];
};

// =====================================================================================================================
// the projects, held in the order of their files and looked up by id
export class ProjectRegistry<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given project files into a registry, finding the processes of each project among the given processes
    // its package repository among the given package repositories, its pipeline among the given pipelines and the
    // environments of its stages among the given environments. A failure names the file, and no two projects may share
    // an id or a name.
    public static async read<TSubject>(
        processes: ProcessRegistry<TSubject>,
        packageRepositories: PackageRepositoryRegistry,
        environments: EnvironmentRegistry,
        pipelines: PipelineRegistry,
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<ProjectRegistry<TSubject>> {
        const projects: Project<TSubject>[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const projectPath of files) {
            const resolvedPath: string = path.resolve(projectPath);
            const project: Project<TSubject> = await Project.read(
                processes,
                packageRepositories,
                environments,
                pipelines,
                resolvedPath,
                rootOf(resolvedPath),
            );

            entries.push({
                id: project.id,
                name: project.name,
                source: projectPath,
            });
            projects.push(project);
        }

        checkIdentitiesModule.checkIdentities("Project", entries);

        const result: ProjectRegistry<TSubject> = new ProjectRegistry(projects, new ConfigSources(entries));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid project file and isolates any project that fails validation, references a broken dependency, or
    // collides in id or name
    public static async readAvailable<TSubject>(
        processes: ProcessRegistry<TSubject>,
        packageRepositories: PackageRepositoryRegistry,
        environments: EnvironmentRegistry,
        pipelines: PipelineRegistry,
        files: string[],
        rootOf: (file: string) => string | null = () => null,
    ): Promise<ProjectRegistryReading<TSubject>> {
        const candidates: IdentifiedItem<Project<TSubject>>[] = [];
        const broken: BrokenProject[] = [];
        const problems: string[] = [];

        for (const projectPathValue of files) {
            const resolvedPath: string = path.resolve(projectPathValue);

            try {
                const project: Project<TSubject> = await Project.read(
                    processes,
                    packageRepositories,
                    environments,
                    pipelines,
                    resolvedPath,
                    rootOf(resolvedPath),
                );

                candidates.push({
                    item: project,
                    entry: {
                        id: project.id,
                        name: project.name,
                        source: resolvedPath,
                    },
                });
            }
            catch (error) {
                const rawProblem: string = error instanceof Error ? error.message : String(error);
                const summary: BrokenFileSummary = await inspectBrokenFileModule.inspectBrokenFile(
                    resolvedPath,
                    "project",
                );

                problems.push(`projects: ${rawProblem}`);
                broken.push({
                    id: summary.id,
                    repositoryId: null,
                    name: summary.name,
                    file: resolvedPath,
                    pipelineName: summary.pipelineName,
                    packageDescriptions: summary.packageDescriptions,
                    stages: ProjectRegistry.orderBrokenStages(summary, pipelines),
                    problem: inspectBrokenFileModule.describeEntityProblem(resolvedPath, error),
                });
            }
        }

        const partition: IdentityPartition<Project<TSubject>> = checkIdentitiesModule.partitionIdentities(
            "Project",
            candidates,
        );

        for (const conflictProblem of partition.problems) {
            problems.push(`projects: ${conflictProblem}`);
        }

        for (const conflict of partition.conflicts) {
            broken.push({
                id: conflict.item.id,
                repositoryId: null,
                name: conflict.item.name,
                file: conflict.entry.source,
                pipelineName: conflict.item.pipeline.name,
                packageDescriptions: [...conflict.item.packages.values()].map(
                    (pkg) => `${pkg.name} (${pkg.packageRepository.name})`,
                ),
                stages: conflict.item.pipeline.stageNames().map((stageName) => ({
                    stage: stageName,
                    environmentName: conflict.item.environmentOf(stageName).name,
                })),
                problem: conflict.problem,
            });
        }

        const registry: ProjectRegistry<TSubject> = new ProjectRegistry(
            partition.valid.map((validItem) => validItem.item),
            new ConfigSources(partition.valid.map((validItem) => validItem.entry)),
        );
        const result: ProjectRegistryReading<TSubject> = {
            registry,
            broken,
            problems,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // orders a broken project's stages according to its pipeline when that pipeline loaded cleanly
    private static orderBrokenStages(
        summary: BrokenFileSummary,
        pipelines: PipelineRegistry,
    ): BrokenStageSummary[] {
        let result: BrokenStageSummary[] = summary.projectStages;

        if (summary.pipelineName !== null && pipelines.hasByName(summary.pipelineName)) {
            const pipeline: Pipeline = pipelines.getByName(summary.pipelineName);
            const byStage: Map<string, string> = new Map(
                summary.projectStages.map((item) => [item.stage, item.environmentName]),
            );
            const ordered: BrokenStageSummary[] = [];

            for (const stageName of pipeline.stageNames()) {
                const environmentName: string | undefined = byStage.get(stageName);

                if (environmentName !== undefined) {
                    ordered.push({
                        stage: stageName,
                        environmentName,
                    });
                    byStage.delete(stageName);
                }
            }

            for (const [extraStage, extraEnv] of byStage.entries()) {
                ordered.push({
                    stage: extraStage,
                    environmentName: extraEnv,
                });
            }

            result = ordered;
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // every project, in the order of their files
    private readonly projects: Project<TSubject>[];
    // the files that the things were read from
    public readonly sources: ConfigSources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(projects: Project<TSubject>[], sources: ConfigSources = new ConfigSources()) {
        this.projects = [...projects];
        this.sources = sources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every project, in the order of their files
    public all(): Project<TSubject>[] {
        return [...this.projects];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public has(projectId: string): boolean {
        return this.projects.some((project) => project.id === projectId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the project with the given id; an id that no project has fails, listing the projects there are
    public get(projectId: string): Project<TSubject> {
        const result: Project<TSubject> | undefined = this.projects.find((item) => item.id === projectId);

        if (result === undefined) {
            throw new ConfigError("missing", `Unknown project "${projectId}". Known projects: ${this.describeAll()}.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects as name (id), for error messages
    public describeAll(): string {
        return this.projects.map((project) => `${project.name} (${project.id})`).join(", ") || "none";
    }
}
