import { ConfigError } from "@quantgebra/workdog-config/core/config-error.js";
import { ConfigSources } from "@quantgebra/workdog-config/core/config-sources.js";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";

// =====================================================================================================================
// the global environments, held in name order and looked up by id
export class EnvironmentRegistry {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // every environment, sorted by name
    private readonly environments: Environment[];
    // the files that the things were read from
    public readonly sources: ConfigSources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(environments: Environment[], sources: ConfigSources = new ConfigSources()) {
        this.environments = [...environments].sort((a, b) => a.name.localeCompare(b.name));
        this.sources = sources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every environment, sorted by name
    public all(): Environment[] {
        return [...this.environments];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasByName(environmentName: string): boolean {
        return this.environments.some((environment) => environment.name === environmentName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasById(environmentId: string): boolean {
        return this.environments.some((environment) => environment.id === environmentId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environment with the given name, which is how pipelines refer to an environment; a name that no environment
    // has fails, listing the environments there are
    public getByName(environmentName: string): Environment {
        const result: Environment | undefined = this.environments.find(
            (item) => item.name === environmentName,
        );

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown environment "${environmentName}". Known environments: ${this.describeNames()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environment with the given id, which is how records and the api refer to an environment; an id that no
    // environment has fails, listing the environments there are
    public getById(environmentId: string): Environment {
        const result: Environment | undefined = this.environments.find(
            (item) => item.id === environmentId,
        );

        if (result === undefined) {
            throw new ConfigError(
                "missing",
                `Unknown environment id "${environmentId}". Known environments: ${this.describeAll()}.`,
            );
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the environments, for error messages about a name
    public describeNames(): string {
        return this.environments.map((environment) => environment.name).join(", ") || "none";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the environments as name (id), for error messages about an id
    public describeAll(): string {
        return this.environments.map((environment) => `${environment.name} (${environment.id})`).join(", ") || "none";
    }
}
