import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import { ConfigDirectory, ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import type { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { EnvironmentReader } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type {
    BrokenEnvironment,
    EnvironmentReading,
} from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import { PackageRepositoryPlugin } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import type {
    PackageRepositoryPluginRegistry,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryPlugin.ts";
import { PluginRegistry } from "@quantgebra/yarddog-config/plugins/PluginRegistry.ts";
import { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import type {
    BrokenPackageRepository,
    PackageRepositoryRegistryReading,
} from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import type {
    BrokenPipeline,
    PipelineRegistryReading,
} from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import type {
    BrokenProcess,
    ProcessRegistryReading,
} from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type {
    BrokenProject,
    ProjectRegistryReading,
} from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { StepPlugin, StepPluginRegistry } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";
import type {
    BrokenTarget,
    TargetRegistryReading,
} from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";

// =====================================================================================================================
// what checking a configuration found: how many of each thing it read, and every problem, each starting with the kind
// of thing it is about
export type ConfigurationReport = {
    targetCount: number;
    packageRepositoryCount: number;
    processCount: number;
    environmentCount: number;
    pipelineCount: number;
    projectCount: number;
    problems: string[];
};

// =====================================================================================================================
// the outcome of reading a configuration: the report, and the configuration itself when there was no problem
export type ConfigurationReading<TSubject> = {
    report: ConfigurationReport;
    configuration: Configuration<TSubject> | null;
};

// =====================================================================================================================
// definitions that failed validation or depended on broken definitions, grouped by kind for disabled UI display
export type BrokenConfiguration = {
    targets: BrokenTarget[];
    packageRepositories: BrokenPackageRepository[];
    processes: BrokenProcess[];
    environments: BrokenEnvironment[];
    pipelines: BrokenPipeline[];
    projects: BrokenProject[];
};

// =====================================================================================================================
// the valid subset of a configuration alongside any broken definitions and every problem found
export type AvailableConfigurationReading<TSubject> = {
    report: ConfigurationReport;
    configuration: Configuration<TSubject>;
    broken: BrokenConfiguration;
};

// =====================================================================================================================
// a whole configuration read from a configuration directory with the plugins it needs: the targets, the package
// repositories, the processes, the environments that list the targets, the pipelines through them, and the projects,
// each checked on its own and against the others. The server and the tools read a configuration through this class, so
// they cannot disagree about what is valid.
export class Configuration<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration and fails with every problem found if it is not valid. The projects are all read now, so
    // a project that is not valid is a problem at startup and not at the first deployment.
    public static async load<TSubject>(
        pluginsDirectory: string,
        repositories: ConfigRepositories,
    ): Promise<Configuration<TSubject>> {
        const configurationReading: ConfigurationReading<TSubject> =
            await Configuration.read<TSubject>(pluginsDirectory, repositories);

        if (configurationReading.configuration === null) {
            throw new ConfigError(
                "invalid",
                `Invalid configuration in ${repositories.describe()}:\n`
                + configurationReading.report.problems.map((problem) => `- ${problem}`).join("\n"),
            );
        }

        return configurationReading.configuration;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration and says what came of it, without failing: the configuration when it is valid, and the
    // report of what was read and every problem. A server that reads a configuration while it runs keeps the one it has
    // when the new one is not valid.
    public static async tryLoad<TSubject>(
        pluginsDirectory: string,
        repositories: ConfigRepositories,
    ): Promise<ConfigurationReading<TSubject>> {
        return Configuration.read<TSubject>(pluginsDirectory, repositories);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration only to say whether it is valid, and what is wrong with it if it is not
    public static async check(
        pluginsDirectory: string,
        repositories: ConfigRepositories,
    ): Promise<ConfigurationReport> {
        const configurationReading: ConfigurationReading<unknown> =
            await Configuration.read<unknown>(pluginsDirectory, repositories);

        return configurationReading.report;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an empty collection of broken configuration definitions
    public static emptyBroken(): BrokenConfiguration {
        return {
            targets: [],
            packageRepositories: [],
            processes: [],
            environments: [],
            pipelines: [],
            projects: [],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid entity across all kinds while isolating broken files and broken dependents instead of dropping
    // the entire configuration
    public static async loadAvailable<TSubject>(
        pluginsDirectory: string,
        repositories: ConfigRepositories,
    ): Promise<AvailableConfigurationReading<TSubject>> {
        const report: ConfigurationReport = {
            targetCount: 0,
            packageRepositoryCount: 0,
            processCount: 0,
            environmentCount: 0,
            pipelineCount: 0,
            projectCount: 0,
            problems: [],
        };
        const broken: BrokenConfiguration = Configuration.emptyBroken();
        let context: AutomationContext<TSubject> | null = null;
        let packageRepositoryPlugins: PackageRepositoryPluginRegistry | null = null;
        let targets: TargetRegistry = new TargetRegistry([]);
        let packageRepositories: PackageRepositoryRegistry = new PackageRepositoryRegistry([]);
        let processes: ProcessRegistry<TSubject> = new ProcessRegistry([]);
        let environments: EnvironmentRegistry = new EnvironmentRegistry([]);
        let pipelines: PipelineRegistry = new PipelineRegistry([]);
        let projects: ProjectRegistry<TSubject> = new ProjectRegistry([]);
        let files: ConfigFiles | null = null;

        try {
            files = await repositories.scan();
        }
        catch (error) {
            report.problems.push(`files: ${Configuration.describe(error)}`);
        }

        if (files !== null) {
            for (const unrecognized of files.unrecognizedFiles) {
                report.problems.push(
                    `files: ${unrecognized.file}: "${unrecognized.word}" is not a kind of configuration file `
                    + `(the kinds are ${ConfigDirectory.KINDS.join(", ")}).`,
                );
            }
        }

        try {
            context = await AutomationContext.load<TSubject>(pluginsDirectory);
            packageRepositoryPlugins = await Configuration.loadPackageRepositoryPlugins(pluginsDirectory);
        }
        catch (error) {
            report.problems.push(`plugins: ${Configuration.describe(error)}`);
        }

        if (files !== null && context !== null && packageRepositoryPlugins !== null) {
            const targetReading: TargetRegistryReading = await TargetRegistry.readAvailable(
                context,
                files.files("target"),
            );
            targets = targetReading.registry;
            broken.targets = targetReading.broken;
            report.targetCount = targets.all().length;
            report.problems.push(...targetReading.problems);

            const packageRepositoryReading: PackageRepositoryRegistryReading =
                await PackageRepositoryRegistry.readAvailable(
                    packageRepositoryPlugins,
                    files.files("package-repository"),
                );
            packageRepositories = packageRepositoryReading.registry;
            broken.packageRepositories = packageRepositoryReading.broken;
            report.packageRepositoryCount = packageRepositories.all().length;
            report.problems.push(...packageRepositoryReading.problems);

            const processReading: ProcessRegistryReading<TSubject> = await ProcessRegistry.readAvailable(
                context,
                files.files("process"),
                (file: string) => repositories.rootOf(file),
            );
            processes = processReading.registry;
            broken.processes = processReading.broken;
            report.processCount = processes.all().length;
            report.problems.push(...processReading.problems);

            const brokenTargetNames: Set<string> = new Set(broken.targets.map((item) => item.name));
            const environmentReading: EnvironmentReading = await new EnvironmentReader().readAvailableFiles(
                files.files("environment"),
                targets,
                brokenTargetNames,
            );
            environments = environmentReading.registry;
            broken.environments = environmentReading.broken;
            report.environmentCount = environments.all().length;
            report.problems.push(...environmentReading.problems);

            const pipelineReading: PipelineRegistryReading = await PipelineRegistry.readAvailable(
                files.files("pipeline"),
            );
            pipelines = pipelineReading.registry;
            broken.pipelines = pipelineReading.broken;
            report.pipelineCount = pipelines.all().length;
            report.problems.push(...pipelineReading.problems);

            const projectReading: ProjectRegistryReading<TSubject> = await ProjectRegistry.readAvailable(
                processes,
                packageRepositories,
                environments,
                pipelines,
                files.files("project"),
            );
            projects = projectReading.registry;
            broken.projects = projectReading.broken;
            report.projectCount = projects.all().length;
            report.problems.push(...projectReading.problems);
        }

        Configuration.recordRepositories(repositories, environments, projects);

        for (const brokenEnv of broken.environments) {
            brokenEnv.repositoryId = repositories.repositoryIdOf(brokenEnv.file);
        }

        for (const brokenProj of broken.projects) {
            brokenProj.repositoryId = repositories.repositoryIdOf(brokenProj.file);
        }

        let stepPlugins: StepPluginRegistry<TSubject>;

        if (context === null) {
            stepPlugins = new PluginRegistry<StepPlugin<TSubject, unknown>>("step");
        }
        else {
            stepPlugins = context.stepPluginRegistry;
        }

        const configuration: Configuration<TSubject> = new Configuration(
            repositories,
            stepPlugins,
            targets,
            packageRepositories,
            processes,
            environments,
            pipelines,
            projects,
        );
        const result: AvailableConfigurationReading<TSubject> = {
            report,
            configuration,
            broken,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads everything, one kind of thing after another, and keeps going after a problem where what follows does not
    // depend on what failed: the processes do not need the targets, but the environments do, and the projects need the
    // processes, the package repositories and the pipelines, which need the environments. Plugins that cannot be
    // loaded, and a directory that cannot be read, stop everything, since nothing else can be read without them. A file
    // named like a configuration file but of no known kind is a problem too, since the thing it was meant to define
    // would otherwise just be missing.
    private static async read<TSubject>(
        pluginsDirectory: string,
        repositories: ConfigRepositories,
    ): Promise<ConfigurationReading<TSubject>> {
        const report: ConfigurationReport = {
            targetCount: 0,
            packageRepositoryCount: 0,
            processCount: 0,
            environmentCount: 0,
            pipelineCount: 0,
            projectCount: 0,
            problems: [],
        };
        let context: AutomationContext<TSubject> | null = null;
        let packageRepositoryPlugins: PackageRepositoryPluginRegistry | null = null;
        let targets: TargetRegistry | null = null;
        let packageRepositories: PackageRepositoryRegistry | null = null;
        let processes: ProcessRegistry<TSubject> | null = null;
        let environments: EnvironmentRegistry | null = null;
        let pipelines: PipelineRegistry | null = null;
        let projects: ProjectRegistry<TSubject> | null = null;

        let files: ConfigFiles | null = null;

        try {
            files = await repositories.scan();
        }
        catch (error) {
            report.problems.push(`files: ${Configuration.describe(error)}`);
        }

        if (files !== null) {
            for (const unrecognized of files.unrecognizedFiles) {
                report.problems.push(
                    `files: ${unrecognized.file}: "${unrecognized.word}" is not a kind of configuration file `
                    + `(the kinds are ${ConfigDirectory.KINDS.join(", ")}).`,
                );
            }
        }

        try {
            context = await AutomationContext.load<TSubject>(pluginsDirectory);
            packageRepositoryPlugins = await Configuration.loadPackageRepositoryPlugins(pluginsDirectory);
        }
        catch (error) {
            report.problems.push(`plugins: ${Configuration.describe(error)}`);
        }

        if (files !== null && context !== null && packageRepositoryPlugins !== null) {
            try {
                targets = await TargetRegistry.read(context, files.files("target"));
                report.targetCount = targets.all().length;
            }
            catch (error) {
                report.problems.push(`targets: ${Configuration.describe(error)}`);
                report.problems.push("environments: not checked, because the targets could not be read.");
                report.problems.push("projects: not checked, because the environments could not be read.");
            }

            try {
                packageRepositories = await PackageRepositoryRegistry.read(
                    packageRepositoryPlugins,
                    files.files("package-repository"),
                );
                report.packageRepositoryCount = packageRepositories.all().length;
            }
            catch (error) {
                report.problems.push(`package repositories: ${Configuration.describe(error)}`);
                report.problems.push("projects: not checked, because the package repositories could not be read.");
            }

            try {
                processes = await ProcessRegistry.read(
                    context,
                    files.files("process"),
                    (file: string) => repositories.rootOf(file),
                );
                report.processCount = processes.all().length;
            }
            catch (error) {
                report.problems.push(`processes: ${Configuration.describe(error)}`);
                report.problems.push("projects: not checked, because the processes could not be read.");
            }

            if (targets !== null) {
                try {
                    environments = await new EnvironmentReader().readFiles(files.files("environment"), targets);
                    report.environmentCount = environments.all().length;
                }
                catch (error) {
                    report.problems.push(`environments: ${Configuration.describe(error)}`);
                    report.problems.push("projects: not checked, because the environments could not be read.");
                }
            }

            try {
                pipelines = await PipelineRegistry.read(files.files("pipeline"));
                report.pipelineCount = pipelines.all().length;
            }
            catch (error) {
                report.problems.push(`pipelines: ${Configuration.describe(error)}`);
                report.problems.push("projects: not checked, because the pipelines could not be read.");
            }

            if (packageRepositories !== null && processes !== null && environments !== null) {
                if (pipelines !== null) {
                    try {
                        projects = await ProjectRegistry.read(
                            processes,
                            packageRepositories,
                            environments,
                            pipelines,
                            files.files("project"),
                        );
                        report.projectCount = projects.all().length;
                    }
                    catch (error) {
                        report.problems.push(`projects: ${Configuration.describe(error)}`);
                    }
                }
            }
        }

        Configuration.recordRepositories(repositories, environments, projects);

        let configuration: Configuration<TSubject> | null = null;

        if (
            context !== null && targets !== null && packageRepositories !== null && processes !== null
            && environments !== null && pipelines !== null && projects !== null && report.problems.length === 0
        ) {
            configuration = new Configuration(
                repositories,
                context.stepPluginRegistry,
                targets,
                packageRepositories,
                processes,
                environments,
                pipelines,
                projects,
            );
        }

        return {
            report,
            configuration,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the message of an error, for a report
    private static describe(error: unknown): string {
        let result: string = String(error);

        if (error instanceof Error) {
            result = error.message;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package repository plugins found under a plugins directory
    private static async loadPackageRepositoryPlugins(
        pluginsDirectory: string,
    ): Promise<PackageRepositoryPluginRegistry> {
        const result: PackageRepositoryPluginRegistry =
            await PluginRegistry.load(pluginsDirectory, "package-repository", PackageRepositoryPlugin);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tells each environment and project which config repository its file is in, so that what is given for a config
    // repository can be found for what it holds
    private static recordRepositories<TSubject>(
        repositories: ConfigRepositories,
        environments: EnvironmentRegistry | null,
        projects: ProjectRegistry<TSubject> | null,
    ): void {
        for (const environment of environments?.all() ?? []) {
            environment.repositoryId = Configuration.repositoryOf(repositories, environments?.sources, environment.id);
        }

        for (const project of projects?.all() ?? []) {
            project.repositoryId = Configuration.repositoryOf(repositories, projects?.sources, project.id);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the id of the config repository that the file of the thing with the id is in, null when that is not known
    private static repositoryOf(
        repositories: ConfigRepositories,
        sources: ConfigSources | undefined,
        id: string,
    ): string | null {
        let result: string | null = null;
        const file: string | null = sources?.fileOf(id) ?? null;

        if (file !== null) {
            result = repositories.repositoryIdOf(file);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the config repositories whose files the configuration was read from
    public readonly repositories: ConfigRepositories;
    // the step plugins that processes are read with
    public readonly stepPlugins: StepPluginRegistry<TSubject>;
    // the targets
    public readonly targets: TargetRegistry;
    // the package repositories that projects take their packages from
    public readonly packageRepositories: PackageRepositoryRegistry;
    // the processes that belong to no project
    public readonly processes: ProcessRegistry<TSubject>;
    // the environments, each with the targets in it
    public readonly environments: EnvironmentRegistry;
    // the pipelines, which are the paths that releases take through the environments
    public readonly pipelines: PipelineRegistry;
    // the projects, all of which have been read and checked
    public readonly projects: ProjectRegistry<TSubject>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        repositories: ConfigRepositories,
        stepPlugins: StepPluginRegistry<TSubject>,
        targets: TargetRegistry,
        packageRepositories: PackageRepositoryRegistry,
        processes: ProcessRegistry<TSubject>,
        environments: EnvironmentRegistry,
        pipelines: PipelineRegistry,
        projects: ProjectRegistry<TSubject>,
    ) {
        this.repositories = repositories;
        this.stepPlugins = stepPlugins;
        this.targets = targets;
        this.packageRepositories = packageRepositories;
        this.processes = processes;
        this.environments = environments;
        this.pipelines = pipelines;
        this.projects = projects;
    }
}
