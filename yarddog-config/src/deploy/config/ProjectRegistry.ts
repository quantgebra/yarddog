import { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import type { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import * as checkIdentitiesModule from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import type { IdentifiedEntry } from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { Project } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import type { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";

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
    ): Promise<ProjectRegistry<TSubject>> {
        const projects: Project<TSubject>[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const projectPath of files) {
            const project: Project<TSubject> =
                await Project.read(processes, packageRepositories, environments, pipelines, projectPath);

            entries.push({
                id: project.id,
                name: project.name,
                source: projectPath,
            });
            projects.push(project);
        }

        checkIdentitiesModule.checkIdentities("Project", entries);

        return new ProjectRegistry(projects, new ConfigSources(entries));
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
