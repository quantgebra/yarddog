import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { ActionRegistry } from "@quantgebra/workdog-config/actions/action-registry.js";
import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import { ProcessRegistry } from "@quantgebra/workdog-config/automation/process-registry.js";
import type { StepPluginRegistry } from "@quantgebra/workdog-config/automation/step-plugin.js";
import * as parseConfigModule from "@quantgebra/workdog-config/core/parse-config.js";
import type { TargetRegistry } from "@quantgebra/workdog-config/targets/target-registry.js";
import type { ConfigOrigin } from "@quantgebra/workdog-runtime/git/config-origin.js";
import type { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import { ConfigSnapshot } from "@quantgebra/yarddog-config/deploy/config/ConfigSnapshot.ts";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { EnvironmentRegistry } from "@quantgebra/yarddog-config/deploy/config/EnvironmentRegistry.ts";
import { Project, ProjectJsonSchema } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { ProjectJsonType } from "@quantgebra/yarddog-config/deploy/config/Project.ts";
import type { ProjectRegistry } from "@quantgebra/yarddog-config/deploy/config/ProjectRegistry.ts";
import * as stepSecretsModule from "@quantgebra/yarddog-config/deploy/config/StepSecrets.ts";
import { ConfigBlobRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigBlobRecord.ts";
import { ConfigSnapshotRecord } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import type { ConfigSnapshotEntry } from "@quantgebra/yarddog-runtime/deploy/ConfigSnapshotRecord.ts";
import { DeployError } from "@quantgebra/yarddog-runtime/deploy/DeployError.ts";
import type { Release } from "@quantgebra/yarddog-runtime/deploy/Release.ts";
import type { ReleaseRecord } from "@quantgebra/yarddog-runtime/deploy/ReleaseRecord.ts";

// =====================================================================================================================
// what the folder of a snapshot is written as before it is put in place, so that a deployment never finds one that is
// half written
const WRITING_SUFFIX: string = ".writing-";

// =====================================================================================================================
// the registries whose files a release's configuration is made of, and the config repositories that name the files
export type ConfigurationFiles = {
    readonly stepPlugins: StepPluginRegistry<Release>;
    readonly projects: ProjectRegistry<Release>;
    readonly environments: EnvironmentRegistry;
    readonly targets: TargetRegistry;
    readonly actions?: ActionRegistry | undefined;
    readonly repositories: ConfigRepositories;
    readonly origins: readonly ConfigOrigin[];
};

// =====================================================================================================================
// the process and local actions that a deployment runs, and the hash of the snapshot of the files they were read from
export type ResolvedProcess = {
    process: Process<Release>;
    actions: ActionRegistry;
    configHash: string;
};

// =====================================================================================================================
// what a release runs with: the process of its project (and any local actions it invokes) as it was when the release
// was made
export class ReleaseConfiguration {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    // the configuration of releases whose snapshots are written under a folder of the system's temporary files, which
    // is removed when it is closed; for tests, and for servers that were not told where to put them
    public static async temporary(files: ConfigurationFiles): Promise<ReleaseConfiguration> {
        const directory: string = await fs.mkdtemp(path.join(os.tmpdir(), "yarddog-snapshots-"));
        const result: ReleaseConfiguration = new ReleaseConfiguration(directory, files, true);

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the folder that has a folder for each snapshot that was used
    public readonly directory: string;
    // where the files of the configuration are as they are now, which the snapshots and the fingerprints of
    // environments are made of, and the step plugins that processes are read with
    private readonly files: ConfigurationFiles;
    // whether closing removes the folder
    private readonly isTemporary: boolean;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(directory: string, files: ConfigurationFiles, isTemporary: boolean = false) {
        this.directory = directory;
        this.files = files;
        this.isTemporary = isTemporary;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deploy process that a deployment of the release runs, read from the files that the release was made with
    public async deployProcessOf(
        entityManager: EntityManager,
        project: Project<Release>,
        releaseRecord: ReleaseRecord,
        shouldUseCurrent: boolean,
    ): Promise<ResolvedProcess> {
        let hash: string = releaseRecord.configHash;

        if (shouldUseCurrent) {
            const snapshot: ConfigSnapshot = await this.snapshotOf(entityManager, project);

            hash = snapshot.hash;
        }

        const result: ResolvedProcess = await this.deployProcessWith(entityManager, project, releaseRecord, hash);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the deploy process and local actions that a deployment runs with the snapshot that has the hash, or the current
    // process of the project for an empty hash
    public async deployProcessWith(
        entityManager: EntityManager,
        project: Project<Release>,
        releaseRecord: ReleaseRecord,
        hash: string,
    ): Promise<ResolvedProcess> {
        let result: ResolvedProcess = {
            process: project.deployProcess(),
            actions: this.files.actions ?? new ActionRegistry([]),
            configHash: "",
        };

        if (hash !== "") {
            const snapshot: ConfigSnapshotRecord | null = await ConfigSnapshotRecord.findByHash(entityManager, hash);

            if (snapshot === null) {
                throw new DeployError(
                    "refused",
                    `The configuration that release ${releaseRecord.version} was made with is not stored.`,
                );
            }

            const folder: string = await this.materialize(entityManager, snapshot);
            const actions: ActionRegistry = await this.readSnapshotActions(releaseRecord, snapshot, folder);

            result = {
                process: await this.readDeployProcess(project, releaseRecord, snapshot, folder),
                actions,
                configHash: hash,
            };
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // takes a snapshot of the files that the project runs with now and stores it, in the caller's transaction
    public async snapshotOf(entityManager: EntityManager, project: Project<Release>): Promise<ConfigSnapshot> {
        let result: ConfigSnapshot;

        try {
            result = ConfigSnapshot.collect(this.filesOf(project), this.files.repositories);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new DeployError(
                "refused",
                `The configuration of the project "${project.name}" cannot be kept with a release: ${reason}`,
            );
        }

        await ConfigSnapshotRecord.createUnlessStored(entityManager, result);

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the hash of the snapshot of the files that the project runs with now, without storing it; null when they cannot
    // be read
    public currentHashOf(project: Project<Release>): string | null {
        let result: string | null = null;

        try {
            result = ConfigSnapshot.collect(this.filesOf(project), this.files.repositories).hash;
        }
        catch {
            result = null;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where the configuration in use was read from, for the record of what a release was made from or a deployment ran
    // against: each config repository, and the commit of a git one
    public originsNow(): ConfigOrigin[] {
        const result: ConfigOrigin[] = this.files.origins.map((origin) => ({ ...origin }));

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the hash of the files that define the environment and its targets as they are now
    public fingerprintOf(environment: Environment): string {
        let result: string = "";
        const paths: string[] = [];
        const environmentFile: string | null = this.files.environments.sources.fileOf(environment.id);

        if (environmentFile !== null) {
            paths.push(environmentFile);
        }

        for (const target of environment.targets) {
            const targetFile: string | null = this.files.targets.sources.fileOf(target.id);

            if (targetFile !== null) {
                paths.push(targetFile);
            }
        }

        if (paths.length > 0) {
            try {
                result = ConfigSnapshot.collect(paths, this.files.repositories).hash;
            }
            catch {
                result = "";
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // removes the folder when it was made for this object alone
    public async close(): Promise<void> {
        if (this.isTemporary) {
            await fs.rm(this.directory, {
                recursive: true,
                force: true,
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the folder with the files of the snapshot, written when it is not there or was changed
    private async materialize(entityManager: EntityManager, snapshot: ConfigSnapshotRecord): Promise<string> {
        if (ConfigSnapshot.hashOf(snapshot.entries) !== snapshot.hash) {
            throw new DeployError("refused", `The stored configuration ${snapshot.hash} does not match its hash.`);
        }

        const result: string = path.join(this.directory, snapshot.hash);

        if (!(await this.isIntact(result, snapshot.entries))) {
            await fs.rm(result, {
                recursive: true,
                force: true,
            });
            await this.write(entityManager, result, snapshot.entries);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether the folder is there with exactly the files of the snapshot, each with the content that was stored
    private async isIntact(folder: string, entries: ConfigSnapshotEntry[]): Promise<boolean> {
        let result: boolean = true;

        try {
            for (const entry of entries) {
                const content: Buffer = await fs.readFile(path.join(folder, ...entry.path.split("/")));

                if (crypto.createHash("sha256").update(content).digest("hex") !== entry.sha256) {
                    result = false;
                }
            }
        }
        catch {
            result = false;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // writes the files into a folder of their own, checking each against its hash, and puts it in place in one step
    private async write(entityManager: EntityManager, folder: string, entries: ConfigSnapshotEntry[]): Promise<void> {
        const writingFolder: string = `${folder}${WRITING_SUFFIX}${crypto.randomUUID()}`;
        const contents: Map<string, Buffer> = await ConfigBlobRecord.contentsOf(
            entityManager,
            entries.map((entry) => entry.sha256),
        );

        try {
            for (const entry of entries) {
                const segments: string[] = entry.path.split("/");

                if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
                    throw new DeployError("refused", `The stored configuration has the path ${entry.path}.`);
                }

                const content: Buffer | null = contents.get(entry.sha256) ?? null;

                if (content === null || crypto.createHash("sha256").update(content).digest("hex") !== entry.sha256) {
                    throw new DeployError("refused", `The stored content of ${entry.path} is missing or damaged.`);
                }

                const file: string = path.join(writingFolder, ...segments);

                await fs.mkdir(path.dirname(file), { recursive: true });
                await fs.writeFile(file, content, { mode: 0o444 });
            }

            await fs.mkdir(path.dirname(folder), { recursive: true });

            try {
                await fs.rename(writingFolder, folder);
            }
            catch (error) {
                const code: string | undefined = (error as NodeJS.ErrnoException).code;

                if (code !== "EEXIST" && code !== "ENOTEMPTY") {
                    throw error;
                }
            }
        }
        finally {
            await fs.rm(writingFolder, {
                recursive: true,
                force: true,
            });
        }
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads any local *.action.json files stored in the snapshot folder into an ActionRegistry
    private async readSnapshotActions(
        releaseRecord: ReleaseRecord,
        snapshot: ConfigSnapshotRecord,
        folder: string,
    ): Promise<ActionRegistry> {
        let result: ActionRegistry = new ActionRegistry([]);
        const actionFiles: string[] = snapshot.entries
            .filter((entry) => entry.path.endsWith(".action.json"))
            .map((entry) => path.join(folder, ...entry.path.split("/")));

        if (actionFiles.length > 0) {
            try {
                result = await ActionRegistry.read(actionFiles, () => folder);
            }
            catch (error) {
                const reason: string = error instanceof Error ? error.message : String(error);

                throw new DeployError(
                    "refused",
                    `The actions of release ${releaseRecord.version} cannot be read from the files it was made with: `
                    + reason,
                );
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the processes of the snapshot from its folder, and takes the deploy process of the project among them
    private async readDeployProcess(
        project: Project<Release>,
        releaseRecord: ReleaseRecord,
        snapshot: ConfigSnapshotRecord,
        folder: string,
    ): Promise<Process<Release>> {
        let result: Process<Release>;
        const files: string[] = snapshot.entries
            .filter((entry) => entry.path.endsWith(".process.json"))
            .map((entry) => path.join(folder, ...entry.path.split("/")));
        const name: string = await this.deployProcessName(project, snapshot, folder);

        try {
            const processes: ProcessRegistry<Release> = await ProcessRegistry.read(
                { stepPluginRegistry: this.files.stepPlugins },
                files,
                () => folder,
            );

            result = processes.getByName(name);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new DeployError(
                "refused",
                `The process of release ${releaseRecord.version} cannot be read from the files it was made with: `
                + reason,
            );
        }

        const aliases: Set<string> = new Set(releaseRecord.packages.map((item) => item.alias));

        for (const step of result.steps) {
            for (const alias of step.packageAliases()) {
                if (!aliases.has(alias)) {
                    throw new DeployError(
                        "refused",
                        `The step "${step.name}" of release ${releaseRecord.version} uses the package "${alias}", `
                        + "which the release has no version of.",
                    );
                }
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the name of the process that the snapshot's project file names for the deploy role
    private async deployProcessName(
        project: Project<Release>,
        snapshot: ConfigSnapshotRecord,
        folder: string,
    ): Promise<string> {
        const projectEntry: ConfigSnapshotEntry | undefined =
            snapshot.entries.find((entry) => entry.path.endsWith(".project.json"));
        let result: string = project.deployProcess().name;

        if (projectEntry !== undefined) {
            const text: string = await fs.readFile(path.join(folder, ...projectEntry.path.split("/")), "utf8");
            const projectJson: ProjectJsonType = parseConfigModule.parseConfig(
                ProjectJsonSchema,
                JSON.parse(text),
                `Invalid ${projectEntry.path}`,
            );
            const processName: string | undefined = projectJson.processes[Project.DEPLOY_ROLE];

            if (processName === undefined) {
                throw new DeployError("refused", `${projectEntry.path} names no process for "${Project.DEPLOY_ROLE}".`);
            }

            result = processName;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the files and local action directories that a release of the project runs with
    private filesOf(project: Project<Release>): string[] {
        const result: string[] = [];
        const projectFile: string | null = this.files.projects.sources.fileOf(project.id);

        if (projectFile !== null) {
            result.push(projectFile);
        }

        for (const process of project.processes.values()) {
            result.push(process.path);

            for (const step of process.steps) {
                result.push(...step.files());
            }

            for (const localActionName of stepSecretsModule.localActionNamesInProcess(process)) {
                if (this.files.actions !== undefined && this.files.actions.hasByName(localActionName)) {
                    result.push(this.files.actions.getByName(localActionName).actionDirectory);
                }
            }
        }

        return result;
    }
}
