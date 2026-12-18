import type { EntityManager } from "@mikro-orm/core";
import type { ConfigurationReport } from "@quantgebra/yarddog-config/deploy/config/Configuration.ts";
import type { ConfigRepositoryBuilder } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryBuilder.ts";
import { ConfigRepositoryRecord } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import type { ConfigRepositoryState } from "@quantgebra/yarddog-runtime/configuration/ConfigRepositoryRecord.ts";
import { WorkFailure } from "@quantgebra/yarddog-runtime/work/WorkFailure.ts";
import type { WorkItemHandler } from "@quantgebra/yarddog-runtime/work/WorkItemHandler.ts";
import type { WorkItemRecord } from "@quantgebra/yarddog-runtime/work/WorkItemRecord.ts";
import { ConfigRepositoryError } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryError.ts";
import * as configRepositoryServiceModule from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import type {
    ConfigRepositoryChangeJsonType,
    ConfigRepositoryService,
    RepositoryRead,
} from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";
import { ConfigRepositoryChangeJsonSchema } from "@quantgebra/yarddog-server/configuration/ConfigRepositoryService.ts";

// =====================================================================================================================
// what a change to a config repository made: the repository, and for one that was read again, what the reading found
export type ConfigRepositoryChangeResult = {
    repositoryId: string;
    report: ConfigurationReport | null;
};

// =====================================================================================================================
// does the changes to the config repositories that requests asked for, for the worker, one at a time. Each change is
// an entry point: it reads the definitions in one transaction, fetches and tries the configuration outside any, since
// that waits on other machines, and stores what came of it in another. A refusal is kept with the work item, with every
// problem of the configuration that the change would have made.
export class ConfigRepositoryChangeHandler implements WorkItemHandler {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the kind of work that it does
    public readonly kind: string = configRepositoryServiceModule.CONFIG_REPOSITORY_CHANGE;
    // checks and tries the changes
    private readonly configRepositoryService: ConfigRepositoryService;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(configRepositoryService: ConfigRepositoryService) {
        this.configRepositoryService = configRepositoryService;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // does the change that the item carries, and says which repository it was about
    public async perform(entityManager: EntityManager, item: WorkItemRecord): Promise<ConfigRepositoryChangeResult> {
        let result: ConfigRepositoryChangeResult;
        const change: ConfigRepositoryChangeJsonType = ConfigRepositoryChangeJsonSchema.parse(item.payload);

        try {
            const records: ConfigRepositoryRecord[] = await entityManager.transactional(
                (inner: EntityManager) => ConfigRepositoryRecord.listAll(inner),
            );

            if (change.action === "add") {
                result = await this.add(entityManager, records, change, item.requestedBy);
            }
            else if (change.action === "update") {
                result = await this.update(entityManager, records, change);
            }
            else if (change.action === "remove") {
                result = await this.remove(entityManager, records, change);
            }
            else {
                result = await this.sync(entityManager, records, change);
            }
        }
        catch (error) {
            if (error instanceof ConfigRepositoryError) {
                throw new WorkFailure(error.message, error.problems);
            }

            throw error;
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // adds the repository when the configuration with it is valid, and makes its record in a transaction of its own
    private async add(
        entityManager: EntityManager,
        records: ConfigRepositoryState[],
        change: ConfigRepositoryChangeJsonType,
        createdBy: string,
    ): Promise<ConfigRepositoryChangeResult> {
        const builder: ConfigRepositoryBuilder = await this.configRepositoryService.prepareAdd(
            records,
            change,
            createdBy,
        );

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            builder.create(inner);
        });

        return {
            repositoryId: builder.id,
            report: null,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // changes the repository when the configuration with the change is valid, stores the change in a transaction of
    // its own, and tidies up what the repository no longer uses
    private async update(
        entityManager: EntityManager,
        records: ConfigRepositoryState[],
        change: ConfigRepositoryChangeJsonType,
    ): Promise<ConfigRepositoryChangeResult> {
        const builder: ConfigRepositoryBuilder = await this.configRepositoryService.prepareUpdate(records, change);

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            const storedRepository: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(
                inner,
                builder.id,
            );

            if (storedRepository === null) {
                throw new ConfigRepositoryError("not_found", "There is no such config repository.");
            }

            storedRepository.change(builder);
        });
        await this.configRepositoryService.finishedChanging(builder);

        return {
            repositoryId: builder.id,
            report: null,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // removes the repository when the configuration without it is valid, in a transaction of its own, and then what
    // was fetched for it
    private async remove(
        entityManager: EntityManager,
        records: ConfigRepositoryState[],
        change: ConfigRepositoryChangeJsonType,
    ): Promise<ConfigRepositoryChangeResult> {
        const removedState: ConfigRepositoryState = await this.configRepositoryService.prepareRemove(
            records,
            change.repositoryId,
        );

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            const storedRepository: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(
                inner,
                removedState.id,
            );

            storedRepository?.delete(inner);
        });
        await this.configRepositoryService.forgetRemoved(removedState);

        return {
            repositoryId: removedState.id,
            report: null,
        };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads the repository again, and keeps how that went with its record in a transaction of its own; a reading that
    // found problems is not a failure of the work, since the repository says what they are
    private async sync(
        entityManager: EntityManager,
        records: ConfigRepositoryState[],
        change: ConfigRepositoryChangeJsonType,
    ): Promise<ConfigRepositoryChangeResult> {
        const repositoryRead: RepositoryRead = await this.configRepositoryService.readAgain(
            records,
            change.repositoryId,
        );

        await entityManager.transactional(async (inner: EntityManager): Promise<void> => {
            const storedRepository: ConfigRepositoryRecord | null = await ConfigRepositoryRecord.findById(
                inner,
                repositoryRead.repository.id,
            );

            // a repository that was removed while it was read has no record to change
            storedRepository?.change(repositoryRead.repository);
        });

        return {
            repositoryId: repositoryRead.repository.id,
            report: repositoryRead.report,
        };
    }
}
