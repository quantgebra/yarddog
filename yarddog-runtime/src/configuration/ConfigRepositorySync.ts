import * as crypto from "node:crypto";
import * as path from "node:path";
import type { EntityManager } from "@mikro-orm/core";
import { ConfigRepository } from "@quantgebra/yarddog-config/deploy/config/ConfigRepository.ts";
import type { ConfigOrigin } from "@quantgebra/yarddog-runtime/deploy/ConfigOrigin.ts";
import { ConfigRepositories } from "@quantgebra/yarddog-config/deploy/config/ConfigRepositories.ts";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigurationReloader } from "@quantgebra/yarddog-runtime/configuration/ConfigurationReloader.ts";
import { ConfigRepositoryBuilder } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryBuilder.ts";
import { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { ConfigRepositoryState } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { GitCheckout, GitSupport } from "@quantgebra/yarddog-runtime/configuration/GitSupport.ts";

// =====================================================================================================================
// keeps the configuration in step with the config repositories that are defined: which folders and git repositories
// the configuration is read from and where each came from, reading a repository again (a folder reads its files, a git
// repository is fetched, and the commit that makes a valid configuration is the one in use), and reading the git
// repositories again on the interval that each is set to. Who may change the definitions, and what an administrator
// enters for one, is the product's business: this only does what reading them takes. It neither keeps the definitions
// nor waits for others: the caller reads them in its transaction, makes one change at a time, and stores what this
// says.
export class ConfigRepositorySync {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // makes a configuration the one in use
    private readonly reloader: ConfigurationReloader;
    // fetches git repositories, null when the server has no folder to keep them in
    private readonly gitSupport: GitSupport | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reloader: ConfigurationReloader, gitSupport: GitSupport | null) {
        this.reloader = reloader;
        this.gitSupport = gitSupport;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the config repositories that a configuration is read from: each directory where it is, and each git repository
    // from the folder of the commit that is in use, with the repository's relative configuration path applied. A git
    // repository that was not read yet has nothing to read from, and is left out until it is.
    public repositoriesOf(records: ConfigRepositoryState[]): ConfigRepositories {
        const repositories: ConfigRepository[] = [];

        for (const record of records) {
            if (record.type === "directory") {
                const root: string = path.resolve(record.location, record.path);

                repositories.push(new ConfigRepository(record.name, "directory", root, record.id));
            }
            else if (record.checkoutPath !== "") {
                const root: string = path.resolve(record.checkoutPath, record.path);

                repositories.push(new ConfigRepository(record.name, "git", root, record.id));
            }
        }

        return new ConfigRepositories(repositories);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // where a configuration that is read from the same definitions comes from: each repository that it is read from, in
    // the same way that repositoriesOf has them, and the commit of each git repository that is in use. A directory has
    // no commit, and its files are only as they are on disk when it is read.
    public originsOf(records: ConfigRepositoryState[]): ConfigOrigin[] {
        const result: ConfigOrigin[] = [];

        for (const record of records) {
            if (record.type === "directory") {
                result.push({
                    repository: record.name,
                    type: "directory",
                    location: record.location,
                    path: record.path,
                    ref: "",
                    commit: "",
                });
            }
            else if (record.checkoutPath !== "") {
                result.push({
                    repository: record.name,
                    type: "git",
                    location: record.location,
                    path: record.path,
                    ref: record.ref,
                    commit: record.commit,
                });
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration that the definitions make, and puts it in use when it is valid, with where it came from
    public async reloadFrom(records: ConfigRepositoryState[]): Promise<ConfigurationReport> {
        const result: ConfigurationReport = await this.reloader.reload(
            this.repositoriesOf(records),
            this.originsOf(records),
        );

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the configuration on startup or sync: puts a valid configuration in use, or when no valid configuration has
    // been loaded yet, puts all valid objects in use alongside disabled broken descriptors
    public async loadAvailableFrom(records: ConfigRepositoryState[]): Promise<ConfigurationReport> {
        let result: ConfigurationReport;

        if (this.reloader.loadAvailable !== undefined) {
            result = await this.reloader.loadAvailable(
                this.repositoriesOf(records),
                this.originsOf(records),
            );
        }
        else {
            result = await this.reloadFrom(records);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // makes the config repositories of a list that was written by hand, which a server that has none yet starts with,
    // the ones that it has, in the caller's transaction. Only when it has none: a server that has them is not changed
    // by the list.
    public async importFrom(entityManager: EntityManager, list: ConfigRepositories): Promise<number> {
        let result: number = 0;

        if ((await ConfigRepositoryRecord.count(entityManager)) === 0) {
            for (const repository of list.all()) {
                const builder: ConfigRepositoryBuilder = new ConfigRepositoryBuilder({
                    id: crypto.randomUUID(),
                    name: repository.name,
                    type: "directory",
                    location: repository.root,
                    path: "",
                    ref: "",
                    credential: "none",
                    sshKey: "",
                    pollMinutes: 0,
                    createdAt: new Date(),
                    createdBy: "import",
                });

                builder.create(entityManager);
                result += 1;
            }
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads a config repository again, and says whether the configuration is valid. For a folder that is reading its
    // files again. For a git repository it is fetching it: when the commit is the one that is in use there is nothing
    // to do, and else the configuration of the new commit is tried, and put in use when it is valid; when it is not,
    // the commit that is in use stays, and what is wrong is to be kept with the repository. The builder, started from
    // the repository, says how the read went, and the caller changes its record to that in a transaction of its own.
    public async read(
        record: ConfigRepositoryBuilder,
        others: ConfigRepositoryState[],
    ): Promise<ConfigurationReport> {
        let result: ConfigurationReport;
        const records: ConfigRepositoryState[] = others.map((item) => (item.id === record.id ? record : item));

        record.syncedAt = new Date();
        record.syncMessage = "";

        if (record.type === "directory") {
            result = await this.loadAvailableFrom(records);
        }
        else {
            result = await this.readGit(record, records);
        }

        if (result.problems.length === 0) {
            record.syncState = "ok";
        }
        else {
            record.syncState = "failed";
            record.syncMessage = result.problems.join("\n");
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // fetches a git repository, and puts what it holds in use when it makes a valid configuration
    private async readGit(
        record: ConfigRepositoryBuilder,
        records: ConfigRepositoryState[],
    ): Promise<ConfigurationReport> {
        let result: ConfigurationReport;
        let checkout: GitCheckout | null = null;
        let reason: string = "";

        try {
            checkout = await (this.gitSupport as GitSupport).fetchAndExport(record);
        }
        catch (error) {
            reason = error instanceof Error ? error.message : String(error);
        }

        if (checkout !== null) {
            const isAlreadyInUse: boolean = checkout.commit === record.commit && record.syncState === "ok";

            record.fetchedCommit = checkout.commit;

            if (isAlreadyInUse) {
                // what is in use is what was fetched, and it was valid then, so there is nothing to try
                result = this.emptyReport();
            }
            else {
                const candidate: ConfigRepositoryBuilder = record.copy();

                candidate.commit = checkout.commit;
                candidate.checkoutPath = checkout.checkoutPath;
                result = await this.loadAvailableFrom(records.map((item) => (item.id === record.id ? candidate : item)));

                if (result.problems.length === 0) {
                    record.commit = checkout.commit;
                    record.checkoutPath = checkout.checkoutPath;
                }
            }

            await (this.gitSupport as GitSupport).prune(record.id, [record.commit, record.fetchedCommit]);
        }
        else {
            result = this.failure(`The repository could not be read: ${reason}`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a report with one problem, for a repository that could not be fetched
    private failure(message: string): ConfigurationReport {
        return {
            ...this.emptyReport(),
            problems: [message],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // a report of nothing read and no problem, for a repository whose commit is the one in use already
    private emptyReport(): ConfigurationReport {
        return {
            targetCount: 0,
            packageRepositoryCount: 0,
            processCount: 0,
            environmentCount: 0,
            pipelineCount: 0,
            projectCount: 0,
            problems: [],
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // whether a git repository is to be read again by itself: it is set to be, and its interval has passed since it
    // was read
    public isDue(record: ConfigRepositoryState, now: Date): boolean {
        const elapsedMilliseconds: number = now.getTime() - (record.syncedAt ?? new Date(0)).getTime();
        const isPolled: boolean = record.type === "git" && record.pollMinutes > 0;
        const hasIntervalPassed: boolean = elapsedMilliseconds >= record.pollMinutes * 60000;

        return isPolled && hasIntervalPassed;
    }
}
