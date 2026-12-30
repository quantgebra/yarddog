import { ActionRegistry } from "@quantgebra/workdog-config/actions/action-registry.js";
import type {
    ActionRegistryReading,
    BrokenAction,
} from "@quantgebra/workdog-config/actions/action-registry.js";
import { ActionRepositoryRegistry } from "@quantgebra/workdog-config/actions/action-repository-registry.js";
import type {
    ActionRepositoryRegistryReading,
    BrokenActionRepository,
} from "@quantgebra/workdog-config/actions/action-repository-registry.js";
import { AutomationContext } from "@quantgebra/workdog-config/automation/automation-context.js";
import type { AutomationSubject } from "@quantgebra/workdog-config/automation/automation-subject.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import * as processActionValidationModule from "@quantgebra/workdog-config/automation/process-action-validation.js";
import type {
    ExternalActionSchemaValidator,
} from "@quantgebra/workdog-config/automation/process-action-validation.js";
import { ProcessRegistry } from "@quantgebra/workdog-config/automation/process-registry.js";
import type {
    BrokenProcess,
    ProcessRegistryReading,
} from "@quantgebra/workdog-config/automation/process-registry.js";
import { StepPlugin } from "@quantgebra/workdog-config/automation/step-plugin.js";
import type { StepPluginRegistry } from "@quantgebra/workdog-config/automation/step-plugin.js";
import type { IdentifiedEntry } from "@quantgebra/workdog-config/utils/check-identities.js";
import { ConfigError } from "@quantgebra/workdog-config/utils/config-error.js";
import { ConfigSources } from "@quantgebra/workdog-config/loading/config-sources.js";
import * as inspectBrokenFileModule from "@quantgebra/workdog-config/utils/inspect-broken-file.js";
import { PluginRegistry } from "@quantgebra/workdog-config/loading/plugin-registry.js";
import { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import type {
    BrokenTarget,
    TargetRegistryReading,
} from "@quantgebra/workdog-config/targets/target-registry.js";
import { TargetTypes } from "@quantgebra/workdog-config/targets/target-types.js";
import { ActionStepPlugin } from "@quantgebra/workdog-plugins/quantgebra/step/action/action-step-plugin.js";
import { HttpStepPlugin } from "@quantgebra/workdog-plugins/quantgebra/step/http/http-step-plugin.js";
import { RunStepPlugin } from "@quantgebra/workdog-plugins/quantgebra/step/run/run-step-plugin.js";
import { ScriptStepPlugin } from "@quantgebra/workdog-plugins/quantgebra/step/script/script-step-plugin.js";
import { ConfigDirectory } from "../loading/ConfigDirectory.js";
import type { ConfigFiles } from "../loading/ConfigDirectory.js";
import { ConfigRepositories } from "../loading/ConfigRepositories.js";
import type { AnyConfigRepositories } from "../loading/ConfigRepositories.js";
import { EnvironmentReader } from "../environments/EnvironmentReader.js";
import type {
    BrokenEnvironment,
    EnvironmentReading,
} from "../environments/EnvironmentReader.js";
import { EnvironmentRegistry } from "../environments/EnvironmentRegistry.js";
import { PackageRepositoryPlugin } from "../packages/PackageRepositoryPlugin.js";
import type {
    PackageRepositoryPluginRegistry,
} from "../packages/PackageRepositoryPlugin.js";
import { PackageRepositoryRegistry } from "../packages/PackageRepositoryRegistry.js";
import type {
    BrokenPackageRepository,
    PackageRepositoryRegistryReading,
} from "../packages/PackageRepositoryRegistry.js";
import { PipelineRegistry } from "../pipelines/PipelineRegistry.js";
import type {
    BrokenPipeline,
    PipelineRegistryReading,
} from "../pipelines/PipelineRegistry.js";
import { ProjectRegistry } from "./ProjectRegistry.js";
import type {
    BrokenProject,
    ProjectRegistryReading,
} from "./ProjectRegistry.js";

// =====================================================================================================================
// what checking a configuration found: how many of each thing it read, and every problem, each starting with the kind
// of thing it is about
export type ConfigurationReport = {
    targetCount: number;
    packageRepositoryCount: number;
    actionRepositoryCount?: number | undefined;
    actionCount?: number | undefined;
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
    actionRepositories: BrokenActionRepository[];
    actions: BrokenAction[];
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
// repositories, the action repositories, the local actions, the processes, the environments that list the targets, the
// pipelines through them, and the projects, each checked on its own and against the others.
export class Configuration<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration and fails with every problem found if it is not valid. The projects are all read now, so
    // a project that is not valid is a problem at startup and not at the first deployment.
    public static async load<TSubject>(
        pluginsDirectory: string,
        repositories: AnyConfigRepositories,
        externalActionValidator: ExternalActionSchemaValidator | null = null,
    ): Promise<Configuration<TSubject>> {
        const yarddogRepositories: ConfigRepositories = ConfigRepositories.fromAny(repositories);
        const configurationReading: ConfigurationReading<TSubject> = await Configuration.read<TSubject>(
            pluginsDirectory,
            yarddogRepositories,
            externalActionValidator,
        );

        if (configurationReading.configuration === null) {
            throw new ConfigError(
                "invalid",
                `Invalid configuration in ${yarddogRepositories.describe()}:\n`
                + configurationReading.report.problems.map((problem) => `- ${problem}`).join("\n"),
            );
        }

        const result: Configuration<TSubject> = configurationReading.configuration;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration and says what came of it, without failing: the configuration when it is valid, and the
    // report of what was read and every problem
    public static async tryLoad<TSubject>(
        pluginsDirectory: string,
        repositories: AnyConfigRepositories,
        externalActionValidator: ExternalActionSchemaValidator | null = null,
    ): Promise<ConfigurationReading<TSubject>> {
        const yarddogRepositories: ConfigRepositories = ConfigRepositories.fromAny(repositories);
        const result: ConfigurationReading<TSubject> = await Configuration.read<TSubject>(
            pluginsDirectory,
            yarddogRepositories,
            externalActionValidator,
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration only to say whether it is valid, and what is wrong with it if it is not
    public static async check(
        pluginsDirectory: string,
        repositories: AnyConfigRepositories,
        externalActionValidator: ExternalActionSchemaValidator | null = null,
    ): Promise<ConfigurationReport> {
        const yarddogRepositories: ConfigRepositories = ConfigRepositories.fromAny(repositories);
        const configurationReading: ConfigurationReading<AutomationSubject> =
            await Configuration.read<AutomationSubject>(
                pluginsDirectory,
                yarddogRepositories,
                externalActionValidator,
            );
        const result: ConfigurationReport = configurationReading.report;

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an empty configuration report with zero counts and no problems
    public static emptyReport(): ConfigurationReport {
        const result: ConfigurationReport = {
            targetCount: 0,
            packageRepositoryCount: 0,
            actionRepositoryCount: 0,
            actionCount: 0,
            processCount: 0,
            environmentCount: 0,
            pipelineCount: 0,
            projectCount: 0,
            problems: [],
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // an empty collection of broken configuration definitions
    public static emptyBroken(): BrokenConfiguration {
        const result: BrokenConfiguration = {
            targets: [],
            packageRepositories: [],
            actionRepositories: [],
            actions: [],
            processes: [],
            environments: [],
            pipelines: [],
            projects: [],
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // loads YardDog's step plugins from pluginsDirectory alongside WorkDog's built-in step plugins and target types
    public static async loadAutomationContext<TSubject>(
        pluginsDirectory: string,
    ): Promise<AutomationContext<TSubject>> {
        const stepPluginRegistry: StepPluginRegistry<TSubject> = await PluginRegistry.load(
            pluginsDirectory,
            "step",
            StepPlugin,
        );
        const builtInPlugins: readonly [string, StepPlugin<TSubject, unknown>][] = [
            [
                "quantgebra.step.run.RunStepPlugin",
                new RunStepPlugin<AutomationSubject>() as unknown as StepPlugin<TSubject, unknown>,
            ],
            [
                "quantgebra.step.action.ActionStepPlugin",
                new ActionStepPlugin<AutomationSubject>() as unknown as StepPlugin<TSubject, unknown>,
            ],
            [
                "quantgebra.step.http.HttpStepPlugin",
                new HttpStepPlugin<AutomationSubject>() as unknown as StepPlugin<TSubject, unknown>,
            ],
            [
                "quantgebra.step.script.ScriptStepPlugin",
                new ScriptStepPlugin<AutomationSubject>() as unknown as StepPlugin<TSubject, unknown>,
            ],
        ];
        const registeredNames: Set<string> = new Set(stepPluginRegistry.pluginNames());

        for (const [pluginName, pluginInstance] of builtInPlugins) {
            if (!registeredNames.has(pluginName)) {
                stepPluginRegistry.register(pluginName, pluginInstance);
            }
        }

        const result: AutomationContext<TSubject> = new AutomationContext(
            stepPluginRegistry,
            TargetTypes.builtIn(),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid entity across all kinds while isolating broken files and broken dependents instead of dropping
    // the entire configuration
    public static async loadAvailable<TSubject>(
        pluginsDirectory: string,
        repositories: AnyConfigRepositories,
    ): Promise<AvailableConfigurationReading<TSubject>> {
        const yarddogRepositories: ConfigRepositories = ConfigRepositories.fromAny(repositories);
        const report: ConfigurationReport = Configuration.emptyReport();
        const broken: BrokenConfiguration = Configuration.emptyBroken();
        let context: AutomationContext<TSubject> | null = null;
        let packageRepositoryPlugins: PackageRepositoryPluginRegistry | null = null;
        let targets: TargetRegistry = new TargetRegistry([]);
        let packageRepositories: PackageRepositoryRegistry = new PackageRepositoryRegistry([]);
        let actionRepositories: ActionRepositoryRegistry = new ActionRepositoryRegistry([]);
        let actions: ActionRegistry = new ActionRegistry([]);
        let processes: ProcessRegistry<TSubject> = new ProcessRegistry([]);
        let environments: EnvironmentRegistry = new EnvironmentRegistry([]);
        let pipelines: PipelineRegistry = new PipelineRegistry([]);
        let projects: ProjectRegistry<TSubject> = new ProjectRegistry([]);
        let files: ConfigFiles | null = null;

        try {
            files = await yarddogRepositories.scan();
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
            context = await Configuration.loadAutomationContext<TSubject>(pluginsDirectory);
            packageRepositoryPlugins = await Configuration.loadPackageRepositoryPlugins(pluginsDirectory);
        }
        catch (error) {
            report.problems.push(`plugins: ${Configuration.describe(error)}`);
        }

        if (files !== null && context !== null && packageRepositoryPlugins !== null) {
            const rootOf: (file: string) => string | null = (file: string) => yarddogRepositories.rootOf(file);
            const targetReading: TargetRegistryReading = await TargetRegistry.readAvailable(
                context,
                files.files("target"),
                rootOf,
            );
            targets = targetReading.registry;
            broken.targets = targetReading.broken;
            report.targetCount = targets.all().length;
            report.problems.push(...targetReading.problems);

            const packageRepositoryReading: PackageRepositoryRegistryReading =
                await PackageRepositoryRegistry.readAvailable(
                    packageRepositoryPlugins,
                    files.files("package-repository"),
                    rootOf,
                );
            packageRepositories = packageRepositoryReading.registry;
            broken.packageRepositories = packageRepositoryReading.broken;
            report.packageRepositoryCount = packageRepositories.all().length;
            report.problems.push(...packageRepositoryReading.problems);

            const actionRepositoryReading: ActionRepositoryRegistryReading =
                await ActionRepositoryRegistry.readAvailable(
                    files.files("action-repository"),
                    rootOf,
                );
            actionRepositories = actionRepositoryReading.registry;
            broken.actionRepositories = actionRepositoryReading.broken;
            report.actionRepositoryCount = actionRepositories.all().length;
            report.problems.push(...actionRepositoryReading.problems);

            const actionReading: ActionRegistryReading = await ActionRegistry.readAvailable(
                files.files("action"),
                rootOf,
            );
            actions = actionReading.registry;
            broken.actions = actionReading.broken;
            report.actionCount = actions.all().length;
            report.problems.push(...actionReading.problems);

            const processReading: ProcessRegistryReading<TSubject> = await ProcessRegistry.readAvailable(
                context,
                files.files("process"),
                rootOf,
            );
            const validatedProcesses: ProcessRegistryReading<TSubject> =
                await Configuration.partitionProcessesByActionValidity(
                    processReading,
                    actions,
                    actionRepositories,
                );
            processes = validatedProcesses.registry;
            broken.processes = validatedProcesses.broken;
            report.processCount = processes.all().length;
            report.problems.push(...validatedProcesses.problems);

            const brokenTargetNames: Set<string> = new Set(broken.targets.map((item) => item.name));
            const environmentReading: EnvironmentReading = await new EnvironmentReader().readAvailableFiles(
                files.files("environment"),
                targets,
                brokenTargetNames,
                rootOf,
            );
            environments = environmentReading.registry;
            broken.environments = environmentReading.broken;
            report.environmentCount = environments.all().length;
            report.problems.push(...environmentReading.problems);

            const pipelineReading: PipelineRegistryReading = await PipelineRegistry.readAvailable(
                files.files("pipeline"),
                rootOf,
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
                rootOf,
            );
            projects = projectReading.registry;
            broken.projects = projectReading.broken;
            report.projectCount = projects.all().length;
            report.problems.push(...projectReading.problems);
        }

        Configuration.recordRepositories(yarddogRepositories, environments, projects);

        for (const brokenEnv of broken.environments) {
            brokenEnv.repositoryId = yarddogRepositories.repositoryIdOf(brokenEnv.file);
        }

        for (const brokenProj of broken.projects) {
            brokenProj.repositoryId = yarddogRepositories.repositoryIdOf(brokenProj.file);
        }

        let stepPlugins: StepPluginRegistry<TSubject>;

        if (context === null) {
            stepPlugins = new PluginRegistry<StepPlugin<TSubject, unknown>>("step");
        }
        else {
            stepPlugins = context.stepPluginRegistry;
        }

        const configuration: Configuration<TSubject> = new Configuration(
            yarddogRepositories,
            stepPlugins,
            targets,
            packageRepositories,
            processes,
            environments,
            pipelines,
            projects,
            actionRepositories,
            actions,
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
    // depend on what failed
    private static async read<TSubject>(
        pluginsDirectory: string,
        repositories: ConfigRepositories,
        externalActionValidator: ExternalActionSchemaValidator | null,
    ): Promise<ConfigurationReading<TSubject>> {
        const report: ConfigurationReport = Configuration.emptyReport();
        let context: AutomationContext<TSubject> | null = null;
        let packageRepositoryPlugins: PackageRepositoryPluginRegistry | null = null;
        let targets: TargetRegistry | null = null;
        let packageRepositories: PackageRepositoryRegistry | null = null;
        let actionRepositories: ActionRepositoryRegistry | null = null;
        let actions: ActionRegistry | null = null;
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
            context = await Configuration.loadAutomationContext<TSubject>(pluginsDirectory);
            packageRepositoryPlugins = await Configuration.loadPackageRepositoryPlugins(pluginsDirectory);
        }
        catch (error) {
            report.problems.push(`plugins: ${Configuration.describe(error)}`);
        }

        if (files !== null && context !== null && packageRepositoryPlugins !== null) {
            const rootOf: (file: string) => string | null = (file: string) => repositories.rootOf(file);

            try {
                targets = await TargetRegistry.read(context, files.files("target"), rootOf);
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
                    rootOf,
                );
                report.packageRepositoryCount = packageRepositories.all().length;
            }
            catch (error) {
                report.problems.push(`package repositories: ${Configuration.describe(error)}`);
                report.problems.push("projects: not checked, because the package repositories could not be read.");
            }

            try {
                actionRepositories = await ActionRepositoryRegistry.read(files.files("action-repository"), rootOf);
                report.actionRepositoryCount = actionRepositories.all().length;
            }
            catch (error) {
                report.problems.push(`action repositories: ${Configuration.describe(error)}`);
            }

            try {
                actions = await ActionRegistry.read(
                    files.files("action"),
                    rootOf,
                );
                report.actionCount = actions.all().length;
            }
            catch (error) {
                report.problems.push(`actions: ${Configuration.describe(error)}`);
            }

            try {
                processes = await ProcessRegistry.read(
                    context,
                    files.files("process"),
                    rootOf,
                );
                report.processCount = processes.all().length;
            }
            catch (error) {
                report.problems.push(`processes: ${Configuration.describe(error)}`);
                report.problems.push("projects: not checked, because the processes could not be read.");
            }

            if (processes !== null && actionRepositories !== null && actions !== null) {
                let hasProcessActionFailure: boolean = false;

                for (const processItem of processes.all()) {
                    try {
                        await processActionValidationModule.validateProcessActionSteps(
                            processItem,
                            actions,
                            actionRepositories,
                            externalActionValidator,
                        );
                    }
                    catch (error) {
                        hasProcessActionFailure = true;
                        report.problems.push(`processes: ${processItem.path}: ${Configuration.describe(error)}`);
                    }
                }

                if (hasProcessActionFailure) {
                    processes = null;
                    report.problems.push("projects: not checked, because the processes could not be read.");
                }
            }

            if (targets !== null) {
                try {
                    environments = await new EnvironmentReader().readFiles(
                        files.files("environment"),
                        targets,
                        rootOf,
                    );
                    report.environmentCount = environments.all().length;
                }
                catch (error) {
                    report.problems.push(`environments: ${Configuration.describe(error)}`);
                    report.problems.push("projects: not checked, because the environments could not be read.");
                }
            }

            try {
                pipelines = await PipelineRegistry.read(files.files("pipeline"), rootOf);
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
                            rootOf,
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
        const areAllRegistriesLoaded: boolean = context !== null
            && targets !== null
            && packageRepositories !== null
            && actionRepositories !== null
            && actions !== null
            && processes !== null
            && environments !== null
            && pipelines !== null
            && projects !== null;

        if (
            areAllRegistriesLoaded
            && context !== null
            && targets !== null
            && packageRepositories !== null
            && actionRepositories !== null
            && actions !== null
            && processes !== null
            && environments !== null
            && pipelines !== null
            && projects !== null
            && report.problems.length === 0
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
                actionRepositories,
                actions,
            );
        }

        const result: ConfigurationReading<TSubject> = {
            report,
            configuration,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // isolates processes whose ActionStep references fail cross-validation against loaded actions/actionRepositories
    private static async partitionProcessesByActionValidity<TSubject>(
        processReading: ProcessRegistryReading<TSubject>,
        actions: ActionRegistry,
        actionRepositories: ActionRepositoryRegistry,
    ): Promise<ProcessRegistryReading<TSubject>> {
        const validProcesses: Process<TSubject>[] = [];
        const validEntries: IdentifiedEntry[] = [];
        const broken: BrokenProcess[] = [...processReading.broken];
        const problems: string[] = [...processReading.problems];

        for (const processItem of processReading.registry.all()) {
            const sourceFile: string = processReading.registry.sources.fileOf(processItem.id) ?? processItem.path;

            try {
                await processActionValidationModule.validateProcessActionSteps(
                    processItem,
                    actions,
                    actionRepositories,
                    null,
                );
                validProcesses.push(processItem);
                validEntries.push({
                    id: processItem.id,
                    name: processItem.name,
                    source: sourceFile,
                });
            }
            catch (error) {
                const rawProblem: string = Configuration.describe(error);
                problems.push(`processes: ${sourceFile}: ${rawProblem}`);
                broken.push({
                    id: processItem.id,
                    name: processItem.name,
                    file: sourceFile,
                    stepCount: processItem.steps.length,
                    problem: inspectBrokenFileModule.describeEntityProblem(sourceFile, error),
                });
            }
        }

        broken.sort((left, right) => left.name.localeCompare(right.name));

        const result: ProcessRegistryReading<TSubject> = {
            registry: new ProcessRegistry(validProcesses, new ConfigSources(validEntries)),
            broken,
            problems,
        };

        return result;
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
    // tells each environment and project which config repository its file is in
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
    // the action repositories from which reusable npm, git, or directory actions are resolved
    public readonly actionRepositories: ActionRepositoryRegistry;
    // the local reusable actions defined in the config repositories
    public readonly actions: ActionRegistry;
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
        actionRepositories: ActionRepositoryRegistry = new ActionRepositoryRegistry([]),
        actions: ActionRegistry = new ActionRegistry([]),
    ) {
        this.repositories = repositories;
        this.stepPlugins = stepPlugins;
        this.targets = targets;
        this.packageRepositories = packageRepositories;
        this.actionRepositories = actionRepositories;
        this.actions = actions;
        this.processes = processes;
        this.environments = environments;
        this.pipelines = pipelines;
        this.projects = projects;
    }
}
