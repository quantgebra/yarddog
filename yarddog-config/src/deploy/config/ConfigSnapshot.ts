import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import type { ConfigRepositories, ConfigSource } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";

// =====================================================================================================================
// the largest file that a snapshot takes in, and the largest snapshot; a configuration is text, so a bigger file is a
// mistake (a data file or a build output in a step's folder) that would fill the database with every release
const MAXIMUM_FILE_BYTES: number = 1024 * 1024;
const MAXIMUM_SNAPSHOT_BYTES: number = 8 * 1024 * 1024;

// =====================================================================================================================
// where a file that is in none of the config repositories is kept in a snapshot, under its absolute path
const EXTERNAL_PREFIX: string = "@external/";

// =====================================================================================================================
// puts paths in order, for sorting
function comparePaths(left: { path: string }, right: { path: string }): number {
    let result: number = 0;

    if (left.path < right.path) {
        result = -1;
    }
    else if (left.path > right.path) {
        result = 1;
    }

    return result;
}

// =====================================================================================================================
// one file of a snapshot: where it is in the configuration, what it holds, and the hash of that
export class ConfigSnapshotFile {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the path of the file: the config repository it is in and its path inside it, with forward slashes
    public readonly path: string;
    // the sha256 of the content, in hex
    public readonly sha256: string;
    // the number of bytes
    public readonly size: number;
    // what the file holds
    public readonly content: Buffer;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(filePath: string, content: Buffer) {
        this.path = filePath;
        this.sha256 = crypto.createHash("sha256").update(content).digest("hex");
        this.size = content.length;
        this.content = content;
    }
}

// =====================================================================================================================
// a copy of the files that a release needs to run: the project file, the processes it uses and the files their steps
// use. Its hash covers every path and every content, so it is the same for the same configuration wherever it is read
// and changes when any of it changes. The targets, the environments and the package repositories are not in it: they
// change on their own, and a release is deployed to whatever they are when it is deployed.
export class ConfigSnapshot {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the snapshot of the files and folders (absolute paths) that are given: a folder is everything inside it (not what
    // is hidden under .git, and not links). A path that does not exist, a file that is too big, or a snapshot that is
    // too big is an error that names it.
    public static collect(paths: string[], repositories: ConfigRepositories): ConfigSnapshot {
        const absolutePaths: Set<string> = new Set();

        for (const somePath of paths) {
            ConfigSnapshot.expand(path.resolve(somePath), absolutePaths);
        }

        const files: ConfigSnapshotFile[] = [];
        let total: number = 0;

        for (const absolute of absolutePaths) {
            const content: Buffer = fs.readFileSync(absolute);

            if (content.length > MAXIMUM_FILE_BYTES) {
                throw new ConfigError(
                    "invalid",
                    `${absolute} is ${content.length} bytes; a file of a release is at most ${MAXIMUM_FILE_BYTES}.`,
                );
            }

            total += content.length;
            files.push(new ConfigSnapshotFile(ConfigSnapshot.nameOf(absolute, repositories), content));
        }

        if (total > MAXIMUM_SNAPSHOT_BYTES) {
            throw new ConfigError(
                "invalid",
                `The files of the release are ${total} bytes; at most ${MAXIMUM_SNAPSHOT_BYTES} are kept.`,
            );
        }

        return new ConfigSnapshot(files);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the files that a path stands for: itself when it is a file, and every file inside it when it is a folder
    private static expand(absolutePath: string, foundPaths: Set<string>): void {
        const stat: fs.Stats = fs.lstatSync(absolutePath);

        if (stat.isFile()) {
            foundPaths.add(absolutePath);
        }
        else if (stat.isDirectory()) {
            for (const entry of fs.readdirSync(absolutePath)) {
                if (entry !== ".git") {
                    ConfigSnapshot.expand(path.join(absolutePath, entry), foundPaths);
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name of a file in a snapshot: in its config repository, else under its absolute path
    private static nameOf(absolutePath: string, repositories: ConfigRepositories): string {
        const source: ConfigSource | null = repositories.locate(absolutePath);
        let result: string = `${EXTERNAL_PREFIX}${absolutePath.split(path.sep).join("/").replace(/^\/+/, "")}`;

        if (source !== null) {
            result = `${source.repositoryName}/${source.file}`;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the hash of files: of each path and the hash of its content, in the order of the paths
    public static hashOf(files: readonly { path: string; sha256: string }[]): string {
        const lines: string[] = [...files]
            .sort(comparePaths)
            .map((file) => `${file.path}\0${file.sha256}\n`);

        return crypto.createHash("sha256").update(lines.join("")).digest("hex");
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the hash of the whole snapshot, in hex
    public readonly hash: string;
    // the files, in the order of their paths
    public readonly files: ConfigSnapshotFile[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(files: ConfigSnapshotFile[]) {
        this.files = [...files].sort(comparePaths);
        this.hash = ConfigSnapshot.hashOf(this.files);
    }
}
