import {
    ConfigDirectory as WorkDogConfigDirectory,
    ConfigFiles as WorkDogConfigFiles,
} from "@quantgebra/workdog-config/loading/config-directory.js";
import type {
    UnrecognizedConfigFile as WorkDogUnrecognizedConfigFile,
} from "@quantgebra/workdog-config/loading/config-directory.js";

// =====================================================================================================================
// the kinds of thing that a configuration file can define. The kind is the word before .json in the name of the file:
// web-1.target.json defines a target.
export type ConfigFileKind =
    | "target"
    | "package-repository"
    | "action-repository"
    | "action"
    | "process"
    | "environment"
    | "pipeline"
    | "project";

export type UnrecognizedConfigFile = WorkDogUnrecognizedConfigFile;

// =====================================================================================================================
// the configuration files found in a configuration directory, by kind
export class ConfigFiles extends WorkDogConfigFiles<ConfigFileKind> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // merges several scanned ConfigFiles sets in repository order
    public static mergeAll(parts: readonly WorkDogConfigFiles<ConfigFileKind>[]): ConfigFiles {
        const merged: WorkDogConfigFiles<ConfigFileKind> = WorkDogConfigFiles.merge(ConfigDirectory.KINDS, parts);
        const byKind: Map<ConfigFileKind, string[]> = new Map();

        for (const kind of ConfigDirectory.KINDS) {
            byKind.set(kind, merged.files(kind));
        }

        const result: ConfigFiles = new ConfigFiles(byKind, merged.unrecognizedFiles);

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        byKind: Map<ConfigFileKind, string[]>,
        unrecognizedFiles: readonly UnrecognizedConfigFile[],
    ) {
        super(ConfigDirectory.KINDS, byKind, unrecognizedFiles);
    }
}

// =====================================================================================================================
// a configuration directory, the folder (usually a git repository) that holds the configuration of the server
export class ConfigDirectory extends WorkDogConfigDirectory<ConfigFileKind> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the kinds of configuration file, in the order in which things are listed
    public static readonly KINDS: readonly ConfigFileKind[] = [
        "target",
        "package-repository",
        "action-repository",
        "action",
        "process",
        "environment",
        "pipeline",
        "project",
    ];

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    constructor(root: string) {
        super(root, ConfigDirectory.KINDS);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // scans the directory for YardDog configuration files
    public override async scan(): Promise<ConfigFiles> {
        const scanned: WorkDogConfigFiles<ConfigFileKind> = await super.scan();
        const result: ConfigFiles = ConfigFiles.mergeAll([scanned]);

        return result;
    }
}
