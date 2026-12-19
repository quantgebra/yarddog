import type { ConfigurationReloader } from "@quantgebra/yarddog-runtime/configuration/ConfigurationReloader.ts";
import { Configuration } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type {
    AvailableConfigurationReading,
    BrokenConfiguration,
    ConfigurationReading,
    ConfigurationReport,
} from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { BrokenEnvironment } from "@quantgebra/yarddog-config/deploy/config/EnvironmentReader.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import type { PackageRepositoryRegistry } from "@quantgebra/yarddog-config/deploy/config/PackageRepositoryRegistry.ts";
import type { PipelineRegistry } from "@quantgebra/yarddog-config/deploy/config/PipelineRegistry.ts";
import type { ProcessRegistry } from "@quantgebra/yarddog-config/automation/config/ProcessRegistry.ts";
import type { BrokenProject } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import type { ConfigOrigin } from "@quantgebra/yarddog-runtime/deploy/ConfigOrigin.ts";
import type { CredentialSource } from "@quantgebra/yarddog-config/automation/config/CredentialSource.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { StepPluginRegistry } from "@quantgebra/yarddog-config/automation/config/StepPlugin.ts";
import type { TargetRegistry } from "@quantgebra/yarddog-config/automation/config/TargetRegistry.ts";

// =====================================================================================================================
// the configuration that the server works with now. It is read from the config repositories, and read again when they
// change; only a configuration that is valid replaces the one in use, so there is always one, the last good one. The
// services of the server hold this object and ask it for the registries each time, so they follow a replacement, and a
// piece of work that began with the old configuration keeps the objects it already has.
export class LiveConfiguration implements ConfigurationReloader {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder of the plugins, which a configuration is read with
    private readonly pluginsDirectory: string;
    // where the secrets that package repositories need are kept, null when the server has nowhere to keep them
    private readonly credentials: CredentialSource | null;
    // the configuration in use
    private configuration: Configuration<Release>;
    // whether a completely valid configuration has been put in use since startup
    private hasValidConfiguration: boolean = false;
    // how many configurations there have been, starting at 1, which tells whether the configuration has changed
    public generation: number = 1;
    // when the configuration in use was read
    public loadedAt: Date = new Date();
    // what was wrong with the configuration that was read last, which is not in use when there is something; empty when
    // it was valid
    public problems: string[] = [];
    // broken definitions from a degraded cold-start load, empty once a completely valid configuration is in use
    public broken: BrokenConfiguration = Configuration.emptyBroken();
    // whether the configuration currently in use is a partial load alongside disabled broken definitions
    public isPartial: boolean = false;
    // where the configuration in use was read from: each config repository, and the commit of a git one
    public origins: ConfigOrigin[] = [];
    // what is told when a configuration has been put in use, such as the groups that are made for what it holds
    private readonly listeners: (() => Promise<void>)[] = [];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        configuration: Configuration<Release>,
        pluginsDirectory: string,
        credentials: CredentialSource | null = null,
    ) {
        this.credentials = credentials;
        this.configuration = configuration;
        this.pluginsDirectory = pluginsDirectory;
        this.useCredentialsIn(configuration);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads a configuration from the config repositories and puts it in use when it is valid, and else leaves the one
    // in use, with the problems that were found kept in the problems. Work that began with the old configuration goes
    // on with it.
    public async reload(repositories: ConfigRepositories, origins: ConfigOrigin[] = []): Promise<ConfigurationReport> {
        const configurationReading: ConfigurationReading<Release> =
            await Configuration.tryLoad<Release>(this.pluginsDirectory, repositories);

        this.problems = configurationReading.report.problems;

        if (configurationReading.configuration !== null) {
            await this.installValid(configurationReading.configuration, origins);
        }

        return configurationReading.report;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration on startup or sync: installs a completely valid configuration when there are no problems,
    // or installs all valid definitions alongside disabled broken definitions when no valid configuration is loaded yet
    public async loadAvailable(
        repositories: ConfigRepositories,
        origins: ConfigOrigin[] = [],
    ): Promise<ConfigurationReport> {
        const configurationReading: ConfigurationReading<Release> =
            await Configuration.tryLoad<Release>(this.pluginsDirectory, repositories);

        this.problems = configurationReading.report.problems;

        if (configurationReading.configuration !== null) {
            await this.installValid(configurationReading.configuration, origins);
        }
        else if (!this.hasValidConfiguration) {
            const availableReading: AvailableConfigurationReading<Release> =
                await Configuration.loadAvailable<Release>(this.pluginsDirectory, repositories);

            this.useCredentialsIn(availableReading.configuration);
            this.configuration = availableReading.configuration;
            this.broken = availableReading.broken;
            this.isPartial = true;
            this.origins = origins;
            this.loadedAt = new Date();
            await this.notifyListeners();
        }

        return configurationReading.report;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds a broken project by id when one was read with a valid UUID header
    public brokenProjectById(projectId: string): BrokenProject | null {
        const found: BrokenProject | undefined = this.broken.projects.find((item) => item.id === projectId);

        return found ?? null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds a broken environment by id when one was read with a valid UUID header
    public brokenEnvironmentById(environmentId: string): BrokenEnvironment | null {
        const found: BrokenEnvironment | undefined = this.broken.environments.find((item) => item.id === environmentId);

        return found ?? null;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // has the listener called every time that a configuration has been put in use
    public onReloaded(listener: () => Promise<void>): void {
        this.listeners.push(listener);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repositories whose files the configuration was read from
    public get repositories(): ConfigRepositories {
        return this.configuration.repositories;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the step plugins that processes are read with
    public get stepPlugins(): StepPluginRegistry<Release> {
        return this.configuration.stepPlugins;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the targets
    public get targets(): TargetRegistry {
        return this.configuration.targets;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the package repositories that projects take their packages from
    public get packageRepositories(): PackageRepositoryRegistry {
        return this.configuration.packageRepositories;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the processes of the configuration
    public get processes(): ProcessRegistry<Release> {
        return this.configuration.processes;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environments, each with the targets in it
    public get environments(): EnvironmentRegistry {
        return this.configuration.environments;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the pipelines, which the projects name
    public get pipelines(): PipelineRegistry {
        return this.configuration.pipelines;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the projects
    public get projects(): ProjectRegistry<Release> {
        return this.configuration.projects;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // installs a completely valid configuration and notifies listeners
    private async installValid(configuration: Configuration<Release>, origins: ConfigOrigin[]): Promise<void> {
        this.useCredentialsIn(configuration);
        this.configuration = configuration;
        this.broken = Configuration.emptyBroken();
        this.isPartial = false;
        this.hasValidConfiguration = true;
        this.origins = origins;
        this.generation += 1;
        this.loadedAt = new Date();
        await this.notifyListeners();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // notifies every registered reload listener without letting one failure block the rest
    private async notifyListeners(): Promise<void> {
        for (const listener of this.listeners) {
            await listener().catch((error: unknown) => {
                console.error("Something that follows a configuration failed:", error);
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // tells the package repositories of a configuration where their credentials are, which is not in the configuration
    private useCredentialsIn(configuration: Configuration<Release>): void {
        for (const repository of configuration.packageRepositories.all()) {
            repository.useCredentials(this.credentials);
        }
    }
}
