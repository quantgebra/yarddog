import * as path from "node:path";
import {
    ConfigRepository as WorkDogConfigRepository,
    ConfigRepositoryJsonSchema as WorkDogConfigRepositoryJsonSchema,
} from "@quantgebra/workdog-config/core/config-directory.js";
import type {
    ConfigRepositoryJsonType as WorkDogConfigRepositoryJsonType,
} from "@quantgebra/workdog-config/core/config-directory.js";
import { ConfigDirectory } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";
import type { ConfigFileKind } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";

export const ConfigRepositoryJsonSchema = WorkDogConfigRepositoryJsonSchema;

export type ConfigRepositoryJsonType = WorkDogConfigRepositoryJsonType;

// =====================================================================================================================
// a place that holds configuration files: the targets, package repositories, action repositories, actions, processes,
// environments, pipelines and projects of some of the people who use the server
export class ConfigRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // creates the config repository that an entry of the list describes; a relative path starts at the given folder
    public static fromJson(
        repositoryJson: ConfigRepositoryJsonType,
        baseDirectory: string,
    ): ConfigRepository {
        const result: ConfigRepository = new ConfigRepository(
            repositoryJson.name,
            repositoryJson.type,
            path.resolve(baseDirectory, repositoryJson.path),
        );

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier of the config repository, which never changes
    public readonly id: string;
    // what people call the config repository, unique among them
    public readonly name: string;
    // what kind of place it is: a directory, or a git repository
    public readonly type: "directory" | "git";
    // absolute path of the configuration root
    public readonly root: string;
    // finds the configuration files in the folder
    public readonly directory: ConfigDirectory;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, type: "directory" | "git", folderPath: string, id: string = name) {
        this.id = id;
        this.name = name;
        this.type = type;
        this.root = folderPath;
        this.directory = new ConfigDirectory(folderPath);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // converts this repository into WorkDog's generic ConfigRepository<ConfigFileKind>
    public toWorkDogRepository(): WorkDogConfigRepository<ConfigFileKind> {
        const result: WorkDogConfigRepository<ConfigFileKind> = new WorkDogConfigRepository<ConfigFileKind>(
            this.name,
            this.type,
            this.root,
            ConfigDirectory.KINDS,
            this.id,
        );

        return result;
    }
}
