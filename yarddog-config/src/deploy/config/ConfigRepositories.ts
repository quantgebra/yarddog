import * as z from "zod";
import * as fs from "node:fs";
import * as path from "node:path";
import { ConfigFiles } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import {
    ConfigRepository,
    ConfigRepositoryJsonSchema,
} from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";
import type { ConfigRepositoryJsonType } from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import * as parseConfigModule from "@quantgebra/yarddog-config/utils/parseConfig.ts";

// =====================================================================================================================
// the file that lists the config repositories of a server
export const ConfigRepositoriesJsonSchema = z.strictObject({
    repositories: z.array(ConfigRepositoryJsonSchema).min(1),
});

export type ConfigRepositoriesJsonType = z.infer<typeof ConfigRepositoriesJsonSchema>;

// =====================================================================================================================
// where a configuration file is: the config repository it is in, and its path inside it with forward slashes
export type ConfigSource = {
    repositoryName: string;
    file: string;
};

// =====================================================================================================================
// the config repositories of a server. Together their files are one configuration: names are unique per kind across all
// of them, so a project in one repository can use an environment or a pipeline from another, and two files that define
// the same thing are a problem wherever they are.
export class ConfigRepositories {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the list of config repositories from a file; relative paths in it start at the folder of the file. A file
    // that is not valid, or that names two repositories alike, is an error that names the file.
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

        return new ConfigRepositories(repositories);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repositories that a path stands for: a list file, or a single folder, which is a config repository
    // named after the folder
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

        return new ConfigRepositories([new ConfigRepository(path.basename(absolutePath), "directory", absolutePath)]);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the config repositories, in the order of the list
    private readonly repositories: ConfigRepository[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(repositories: ConfigRepository[]) {
        this.repositories = [...repositories];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every config repository, in the order of the list
    public all(): ConfigRepository[] {
        return [...this.repositories];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the paths of the config repositories, for error messages
    public describe(): string {
        return this.repositories.map((repository) => repository.root).join(", ");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the id of the config repository that a configuration file is in; null for a file in none of them
    public repositoryIdOf(file: string): string | null {
        let result: string | null = null;

        for (const repository of this.repositories) {
            const relativePath: string = path.relative(repository.root, file);
            const isOutside: boolean = relativePath.startsWith("..") || path.isAbsolute(relativePath);
            const isInside: boolean = relativePath !== "" && !isOutside;

            if (isInside && result === null) {
                result = repository.id;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the root folder of the config repository that a configuration file is in; null for a file in none of them
    public rootOf(file: string): string | null {
        let result: string | null = null;

        for (const repository of this.repositories) {
            const relativePath: string = path.relative(repository.root, file);
            const isOutside: boolean = relativePath.startsWith("..") || path.isAbsolute(relativePath);
            const isInside: boolean = relativePath !== "" && !isOutside;
            const shouldSelect: boolean = isInside && result === null;

            if (shouldSelect) {
                result = repository.root;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // which config repository a configuration file is in, and where inside it; null for a file in none of them
    public locate(file: string): ConfigSource | null {
        let result: ConfigSource | null = null;

        for (const repository of this.repositories) {
            const relativePath: string = path.relative(repository.root, file);
            const isOutside: boolean = relativePath.startsWith("..") || path.isAbsolute(relativePath);
            const isInside: boolean = relativePath !== "" && !isOutside;

            if (isInside && result === null) {
                result = {
                    repositoryName: repository.name,
                    file: relativePath.split(path.sep).join("/"),
                };
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the configuration files of every config repository, which together are the files of the configuration; a
    // folder that does not exist is an error that names the config repository
    public async scan(): Promise<ConfigFiles> {
        const scannedFiles: ConfigFiles[] = [];

        for (const repository of this.repositories) {
            try {
                scannedFiles.push(await repository.directory.scan());
            }
            catch (error) {
                const reason: string = error instanceof Error ? error.message : String(error);

                throw new ConfigError("invalid", `Config repository "${repository.name}": ${reason}`);
            }
        }

        return ConfigFiles.merge(scannedFiles);
    }
}
