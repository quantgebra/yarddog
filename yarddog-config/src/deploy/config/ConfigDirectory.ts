import type { Dirent } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";

// =====================================================================================================================
// the kinds of thing that a configuration file can define. The kind is the word before .json in the name of the file:
// web-1.target.json defines a target.
export type ConfigFileKind = "target" | "package-repository" | "process" | "environment" | "pipeline" | "project";

// =====================================================================================================================
// a file named like a configuration file, <name>.<word>.json, whose word is not a kind of configuration file, which is
// most likely a typo that would otherwise silently leave a thing out of the configuration
export type UnrecognizedConfigFile = {
    file: string;
    word: string;
};

// =====================================================================================================================
// the configuration files found in a configuration directory, by kind
export class ConfigFiles {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // the files of several config directories as one, the files of each kind in the order of the directories
    public static merge(parts: ConfigFiles[]): ConfigFiles {
        const byKind: Map<ConfigFileKind, string[]> = new Map();
        const unrecognizedFiles: UnrecognizedConfigFile[] = [];

        for (const kind of ConfigDirectory.KINDS) {
            byKind.set(kind, parts.flatMap((part) => part.files(kind)));
        }

        for (const part of parts) {
            unrecognizedFiles.push(...part.unrecognizedFiles);
        }

        return new ConfigFiles(byKind, unrecognizedFiles);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the files of each kind, as absolute paths in a stable order
    private readonly byKind: Map<ConfigFileKind, string[]>;
    // the files whose names look like those of configuration files, but that are of no known kind
    public readonly unrecognizedFiles: UnrecognizedConfigFile[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(byKind: Map<ConfigFileKind, string[]>, unrecognizedFiles: UnrecognizedConfigFile[]) {
        this.byKind = byKind;
        this.unrecognizedFiles = unrecognizedFiles;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the files that define things of a kind
    public files(kind: ConfigFileKind): string[] {
        return [...(this.byKind.get(kind) ?? [])];
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every configuration file, the files of each kind in the order of ConfigDirectory.KINDS
    public all(): string[] {
        const result: string[] = [];

        for (const kind of ConfigDirectory.KINDS) {
            result.push(...this.files(kind));
        }

        return result;
    }
}

// =====================================================================================================================
// a configuration directory, the folder (usually a git repository) that holds the configuration of the server. What a
// file defines is told by its name and not by the folder it is in: <name>.<kind>.json, such as web-1.target.json,
// deploy.process.json or dev.environment.json. The files can be laid out in the folders as the people who write them
// like, for instance the processes of a project beside its project.json, or all the targets together. This is the one
// place that knows how files are recognized, so the server and the tools agree on it.
export class ConfigDirectory {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the kinds of configuration file, in the order in which things are listed
    public static readonly KINDS: ConfigFileKind[] = [
        "target",
        "package-repository",
        "process",
        "environment",
        "pipeline",
        "project",
    ];

    // -----------------------------------------------------------------------------------------------------------------
    // whether a folder is left out of the search: a folder whose name starts with a dot, such as .git, and node_modules
    private static isSkipped(folderName: string): boolean {
        return folderName.startsWith(".") || folderName === "node_modules";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the word of a file name of the form <name>.<word>.json, or null for any other file name
    private static wordOf(fileName: string): string | null {
        let result: string | null = null;

        if (fileName.endsWith(".json")) {
            const withoutExtension: string = fileName.slice(0, -".json".length);
            const dot: number = withoutExtension.lastIndexOf(".");

            if (dot > 0) {
                result = withoutExtension.slice(dot + 1);
            }
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder that holds the configuration
    public readonly root: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(root: string) {
        this.root = root;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // finds the configuration files in the directory and in the folders below it, by the kind their names tell; a
    // directory that does not exist is an error
    public async scan(): Promise<ConfigFiles> {
        const root: string = path.resolve(this.root);
        const isDirectory: boolean = await fs.stat(root).then((stats) => stats.isDirectory(), () => false);

        if (!isDirectory) {
            throw new ConfigError("missing", `Directory not found: ${root}`);
        }

        const byKind: Map<ConfigFileKind, string[]> = new Map();
        const unrecognizedFiles: UnrecognizedConfigFile[] = [];

        for (const kind of ConfigDirectory.KINDS) {
            byKind.set(kind, []);
        }

        await this.collect(root, byKind, unrecognizedFiles);

        return new ConfigFiles(byKind, unrecognizedFiles);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the files of a folder and of the folders in it to what has been found
    private async collect(
        folder: string,
        byKind: Map<ConfigFileKind, string[]>,
        unrecognizedFiles: UnrecognizedConfigFile[],
    ): Promise<void> {
        const entries: Dirent[] = (await fs.readdir(folder, { withFileTypes: true }))
            .sort((a, b) => a.name.localeCompare(b.name));

        for (const entry of entries) {
            const entryPath: string = path.join(folder, entry.name);

            if (entry.isDirectory()) {
                if (!ConfigDirectory.isSkipped(entry.name)) {
                    await this.collect(entryPath, byKind, unrecognizedFiles);
                }
            }
            else {
                const word: string | null = ConfigDirectory.wordOf(entry.name);
                const kind: ConfigFileKind | undefined = ConfigDirectory.KINDS.find((item) => item === word);

                if (kind !== undefined) {
                    byKind.get(kind)?.push(entryPath);
                }
                else if (word !== null) {
                    unrecognizedFiles.push({
                        file: entryPath,
                        word,
                    });
                }
            }
        }
    }
}
