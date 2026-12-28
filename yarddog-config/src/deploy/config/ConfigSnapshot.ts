import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { ConfigError } from "@quantgebra/workdog-config/core/config-error.js";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type {
    AnyConfigRepositories,
    ConfigSource,
} from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigRepository } from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";

// =====================================================================================================================
// the largest file that a snapshot takes in, and the largest snapshot; a configuration is text, so a bigger file is a
// mistake (a data file or a build output in a step's folder) that would fill the database with every release
const MAXIMUM_FILE_BYTES: number = 1024 * 1024;
const MAXIMUM_SNAPSHOT_BYTES: number = 8 * 1024 * 1024;

// =====================================================================================================================
// where a file is kept in an in-memory test snapshot when no config repositories are configured
const EXTERNAL_PREFIX: string = "@external/";

// =====================================================================================================================
// one configured repository's lexical and resolved directory boundaries for snapshot confinement
type RepositoryBoundary = {
    root: string;
    realRoot: string | null;
};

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
    // is hidden under .git, and not links). A path that does not exist, leaves the configured config repositories, is a
    // file that is too big, or makes a snapshot that is too big is an error that names it.
    public static collect(
        paths: string[],
        repositoriesInput: AnyConfigRepositories,
    ): ConfigSnapshot {
        const repositories: ConfigRepositories = ConfigRepositories.fromAny(repositoriesInput);
        const boundaries: RepositoryBoundary[] = ConfigSnapshot.boundariesOf(repositories);
        const hasConfiguredRepositories: boolean = boundaries.length > 0;
        const absolutePaths: Set<string> = new Set();

        for (const somePath of paths) {
            ConfigSnapshot.expand(path.resolve(somePath), boundaries, absolutePaths);
        }

        const files: ConfigSnapshotFile[] = [];
        let total: number = 0;

        for (const absolute of absolutePaths) {
            if (hasConfiguredRepositories) {
                ConfigSnapshot.requireInsideRepositories(absolute, repositories, boundaries);
            }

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
    // the hash of files: of each path and the hash of its content, in the order of the paths
    public static hashOf(files: readonly { path: string; sha256: string }[]): string {
        const lines: string[] = [...files]
            .sort(comparePaths)
            .map((file) => `${file.path}\0${file.sha256}\n`);

        return crypto.createHash("sha256").update(lines.join("")).digest("hex");
    }

    // -----------------------------------------------------------------------------------------------------------------
    // resolves the lexical and real root paths of every configured config repository
    private static boundariesOf(
        repositories: ConfigRepositories,
    ): RepositoryBoundary[] {
        const configuredRepositories: ConfigRepository[] = repositories.all();
        const result: RepositoryBoundary[] = configuredRepositories.map(
            (repository: ConfigRepository) => {
            const doesRootExist: boolean = fs.existsSync(repository.root);
            let realRoot: string | null = null;

            if (doesRootExist) {
                realRoot = fs.realpathSync(repository.root);
            }

            return {
                root: repository.root,
                realRoot,
            };
        });

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the files that a path stands for: itself when it is a file, and every file inside it when it is a folder;
    // refuses symbolic links that point outside the configured config repositories
    private static expand(
        absolutePath: string,
        boundaries: RepositoryBoundary[],
        foundPaths: Set<string>,
    ): void {
        const stat: fs.Stats = fs.lstatSync(absolutePath);
        const hasConfiguredRepositories: boolean = boundaries.length > 0;

        if (stat.isSymbolicLink()) {
            if (hasConfiguredRepositories) {
                ConfigSnapshot.requireSymlinkInsideRepositories(absolutePath, boundaries);
            }
        }
        else if (stat.isFile()) {
            foundPaths.add(absolutePath);
        }
        else if (stat.isDirectory()) {
            const entries: string[] = fs.readdirSync(absolutePath);

            for (const entry of entries) {
                if (entry !== ".git") {
                    ConfigSnapshot.expand(path.join(absolutePath, entry), boundaries, foundPaths);
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // refuses a symbolic link that lies outside or resolves outside its owning config repository
    private static requireSymlinkInsideRepositories(
        absolutePath: string,
        boundaries: RepositoryBoundary[],
    ): void {
        const boundary: RepositoryBoundary | null = ConfigSnapshot.matchingBoundary(absolutePath, boundaries);

        if (boundary === null) {
            throw new ConfigError("invalid", `${absolutePath} is outside the configured config repositories.`);
        }

        let isTargetInside: boolean = false;

        try {
            const realTarget: string = fs.realpathSync(absolutePath);
            isTargetInside = ConfigSnapshot.isRealPathInside(realTarget, boundary.realRoot);
        }
        catch {
            const rawTarget: string = path.resolve(path.dirname(absolutePath), fs.readlinkSync(absolutePath));
            isTargetInside = ConfigSnapshot.matchingBoundary(rawTarget, [boundary]) !== null;
        }

        if (!isTargetInside) {
            throw new ConfigError("invalid", `${absolutePath} is outside the configured config repositories.`);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // ensures a collected regular file lies lexically and physically inside one of the configured config repositories
    private static requireInsideRepositories(
        absolutePath: string,
        repositories: ConfigRepositories,
        boundaries: RepositoryBoundary[],
    ): void {
        const source: ConfigSource | null = repositories.locate(absolutePath);
        const boundary: RepositoryBoundary | null = ConfigSnapshot.matchingBoundary(absolutePath, boundaries);

        if (source === null || boundary === null) {
            throw new ConfigError("invalid", `${absolutePath} is outside the configured config repositories.`);
        }

        const realFile: string = fs.realpathSync(absolutePath);
        const isRealInside: boolean = ConfigSnapshot.isRealPathInside(realFile, boundary.realRoot);

        if (!isRealInside) {
            throw new ConfigError("invalid", `${absolutePath} is outside the configured config repositories.`);
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the first repository boundary that lexically contains absolutePath, or null when none does
    private static matchingBoundary(
        absolutePath: string,
        boundaries: RepositoryBoundary[],
    ): RepositoryBoundary | null {
        let result: RepositoryBoundary | null = null;

        for (const boundary of boundaries) {
            const relativePath: string = path.relative(boundary.root, absolutePath);
            const isOutside: boolean = relativePath.startsWith("..") || path.isAbsolute(relativePath);
            const isInside: boolean = relativePath !== "" && !isOutside;
            const shouldSelect: boolean = isInside && result === null;

            if (shouldSelect) {
                result = boundary;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a resolved real file path stays strictly inside the resolved real root of its repository
    private static isRealPathInside(realPath: string, realRoot: string | null): boolean {
        let result: boolean = false;

        if (realRoot !== null) {
            const relativePath: string = path.relative(realRoot, realPath);
            const isOutside: boolean = relativePath.startsWith("..") || path.isAbsolute(relativePath);

            result = relativePath !== "" && !isOutside;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name of a file in a snapshot: in its config repository, else under @external when no repositories are set
    private static nameOf(
        absolutePath: string,
        repositories: ConfigRepositories,
    ): string {
        const source: ConfigSource | null = repositories.locate(absolutePath);
        let result: string = `${EXTERNAL_PREFIX}${absolutePath.split(path.sep).join("/").replace(/^\/+/, "")}`;

        if (source !== null) {
            result = `${source.repositoryName}/${source.file}`;
        }

        return result;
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
