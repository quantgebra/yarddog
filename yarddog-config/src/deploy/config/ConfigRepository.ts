import * as z from "zod";
import * as path from "node:path";
import { ConfigDirectory } from "@quantgebra/yarddog-config/deploy/config/ConfigDirectory.ts";

// =====================================================================================================================
// one config repository as written in the file that lists config repositories, which a new server reads once to start
// with: its name, what kind of place it is (a directory), and where it is, relative to the folder of the list when it
// is not absolute. Config repositories of a running server are kept by the server, and may also be git repositories.
export const ConfigRepositoryJsonSchema = z.strictObject({
    name: z.string().trim().min(1),
    type: z.literal("directory"),
    path: z.string().trim().min(1),
});

export type ConfigRepositoryJsonType = z.infer<typeof ConfigRepositoryJsonSchema>;

// =====================================================================================================================
// a place that holds configuration files: the targets, environments, pipelines, processes and projects of some of the
// people who use the server. A configuration is made of the files of all the config repositories together.
export class ConfigRepository {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // creates the config repository that an entry of the list describes; a relative path starts at the given folder
    public static fromJson(repositoryJson: ConfigRepositoryJsonType, baseDirectory: string): ConfigRepository {
        return new ConfigRepository(
            repositoryJson.name,
            repositoryJson.type,
            path.resolve(baseDirectory, repositoryJson.path),
        );
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // identifier of the config repository, which never changes, so that what refers to it survives a rename
    public readonly id: string;
    // what people call the config repository, unique among them; the api and error messages name it
    public readonly name: string;
    // what kind of place it is: a directory, or a git repository, whose files are those of a commit that was exported
    // to a folder
    public readonly type: "directory" | "git";
    // absolute path of the configuration root, after applying any relative path of a managed repository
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
}
