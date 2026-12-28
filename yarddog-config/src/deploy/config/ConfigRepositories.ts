import * as fs from "node:fs";
import * as path from "node:path";
import {
    ConfigRepositories as WorkDogConfigRepositories,
    ConfigRepositoriesJsonSchema as WorkDogConfigRepositoriesJsonSchema,
} from "@quantgebra/workdog-config/core/config-directory.js";
import type {
    ConfigRepositoriesJsonType as WorkDogConfigRepositoriesJsonType,
    ConfigSourceLocation,
} from "@quantgebra/workdog-config/core/config-directory.js";
import { ConfigError } from "@quantgebra/workdog-config/core/config-error.js";
import * as parseConfigModule from "@quantgebra/workdog-config/core/parse-config.js";
import { ConfigDirectory, ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigFileKind } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import { ConfigRepository } from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";
import type { ConfigRepositoryJsonType } from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";

export const ConfigRepositoriesJsonSchema = WorkDogConfigRepositoriesJsonSchema;

export type ConfigRepositoriesJsonType = WorkDogConfigRepositoriesJsonType;

// =====================================================================================================================
// where a configuration file is: the config repository it is in, and its path inside it with forward slashes
export type ConfigSource = {
    repositoryName: string;
    file: string;
};

// =====================================================================================================================
// either a YardDog ConfigRepositories or WorkDog's generic ConfigRepositories<ConfigFileKind>
export type AnyConfigRepositories = ConfigRepositories | WorkDogConfigRepositories<ConfigFileKind>;

// =====================================================================================================================
// the config repositories of a server. Together their files are one configuration: names are unique per kind across all
// of them, so a project in one repository can use an environment or a pipeline from another
export class ConfigRepositories {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // reads the list of config repositories from a file; relative paths in it start at the folder of the file
    public static fromFile(listPath: string): ConfigRepositories {
        const absolutePath: string = path.resolve(listPath);
        let repositoriesJson: ConfigRepositoriesJsonType;

        try {
            repositoriesJson = parseConfigModule.parseConfig(
                ConfigRepositoriesJsonSchema,
                JSON.parse(fs.readFileSync(absolutePath, "utf8")),
                "Invalid list of config repositories",
            );
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new ConfigError("invalid", `${absolutePath}: ${reason}`);
        }

        const repositories: ConfigRepository[] = repositoriesJson.repositories.map(
            (repositoryJson: ConfigRepositoryJsonType) =>
                ConfigRepository.fromJson(repositoryJson, path.dirname(absolutePath)),
        );
        const names: Set<string> = new Set();

        for (const repository of repositories) {
            if (names.has(repository.name)) {
                throw new ConfigError(
                    "conflict",
                    `${absolutePath}: the config repository "${repository.name}" is listed twice.`,
                );
            }

            names.add(repository.name);
        }

        const result: ConfigRepositories = new ConfigRepositories(repositories);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repositories that a path stands for: a list file, or a single folder
    public static fromPath(somePath: string): ConfigRepositories {
        let result: ConfigRepositories;
        const absolutePath: string = path.resolve(somePath);

        if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) {
            result = ConfigRepositories.fromFile(absolutePath);
        }
        else {
            result = ConfigRepositories.fromDirectory(absolutePath);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the one config repository that is a folder, named after the folder
    public static fromDirectory(directory: string): ConfigRepositories {
        const absolutePath: string = path.resolve(directory);
        const result: ConfigRepositories = new ConfigRepositories([
            new ConfigRepository(path.basename(absolutePath), "directory", absolutePath),
        ]);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // normalizes either a YardDog ConfigRepositories or a WorkDog ConfigRepositories<ConfigFileKind>
    public static fromAny(repositories: AnyConfigRepositories): ConfigRepositories {
        let result: ConfigRepositories;

        if (repositories instanceof ConfigRepositories) {
            result = repositories;
        }
        else {
            const converted: ConfigRepository[] = repositories.all().map(
                (item) => new ConfigRepository(item.name, item.type, item.root, item.id),
            );
            result = new ConfigRepositories(converted);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the YardDog config repositories, in the order of the list
    private readonly repositories: readonly ConfigRepository[];
    // the underlying WorkDog ConfigRepositories delegate
    private readonly workdogDelegate: WorkDogConfigRepositories<ConfigFileKind>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(repositories: readonly ConfigRepository[]) {
        this.repositories = [...repositories];
        this.workdogDelegate = new WorkDogConfigRepositories<ConfigFileKind>(
            ConfigDirectory.KINDS,
            repositories.map((item) => item.toWorkDogRepository()),
        );
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every config repository, in the order of the list
    public all(): ConfigRepository[] {
        const result: ConfigRepository[] = [...this.repositories];

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the paths of the config repositories, for error messages
    public describe(): string {
        const result: string = this.workdogDelegate.describe();

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the id of the config repository that a configuration file is in; null for a file in none of them
    public repositoryIdOf(file: string): string | null {
        const result: string | null = this.workdogDelegate.repositoryIdOf(file);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the root folder of the config repository that a configuration file is in; null for a file in none of them
    public rootOf(file: string): string | null {
        const result: string | null = this.workdogDelegate.rootOf(file);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // which config repository a configuration file is in, and where inside it; null for a file in none of them
    public locate(file: string): ConfigSource | null {
        let result: ConfigSource | null = null;
        const located: ConfigSourceLocation | null = this.workdogDelegate.locate(file);

        if (located !== null) {
            result = {
                repositoryName: located.repositoryName,
                file: located.file,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the configuration files of every config repository
    public async scan(): Promise<ConfigFiles> {
        const scanned: WorkDogConfigRepositories<ConfigFileKind> = this.workdogDelegate;
        const result: ConfigFiles = ConfigFiles.mergeAll([await scanned.scan()]);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // returns the equivalent WorkDog ConfigRepositories<ConfigFileKind>
    public toWorkDogRepositories(): WorkDogConfigRepositories<ConfigFileKind> {
        return this.workdogDelegate;
    }
}
