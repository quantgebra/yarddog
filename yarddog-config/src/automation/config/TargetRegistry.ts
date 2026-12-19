import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import type { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import * as checkIdentitiesModule from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import type {
    IdentifiedEntry,
    IdentifiedItem,
    IdentityPartition,
} from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import * as inspectBrokenFileModule from "@quantgebra/yarddog-config/utils/inspectBrokenFile.ts";
import type { BrokenFileSummary } from "@quantgebra/yarddog-config/utils/inspectBrokenFile.ts";
import * as readJsonFileModule from "@quantgebra/yarddog-config/utils/readJsonFile.ts";
import { Target, TargetJsonSchema } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetType } from "@quantgebra/yarddog-config/automation/config/TargetType.ts";

// =====================================================================================================================
// a target file that failed validation or conflicted with another target, kept so the UI can show it as disabled
export type BrokenTarget = {
    id: string | null;
    name: string;
    file: string;
    type: string | null;
    workDirectory: string | null;
    tags: string[];
    problem: string;
};

// =====================================================================================================================
// the valid targets that could be loaded alongside any broken target definitions and their error messages
export type TargetRegistryReading = {
    registry: TargetRegistry;
    broken: BrokenTarget[];
    problems: string[];
};

// =====================================================================================================================
// the global targets, held in name order and looked up by name or by id
export class TargetRegistry {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // reads the given target files into a registry. A failure names the file, and no two targets may share an id or a
    // name.
    public static async read<TSubject>(
        context: AutomationContext<TSubject>,
        files: string[],
    ): Promise<TargetRegistry> {
        const targets: Target[] = [];
        const entries: IdentifiedEntry[] = [];

        for (const file of files) {
            const target: Target = await TargetRegistry.readTarget(context, file);

            entries.push({
                id: target.id,
                name: target.name,
                source: file,
            });
            targets.push(target);
        }

        checkIdentitiesModule.checkIdentities("Target", entries);

        return new TargetRegistry(targets, new ConfigSources(entries));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads every valid target file and isolates broken or colliding target files instead of aborting the whole set
    public static async readAvailable<TSubject>(
        context: AutomationContext<TSubject>,
        files: string[],
    ): Promise<TargetRegistryReading> {
        const candidates: IdentifiedItem<Target>[] = [];
        const broken: BrokenTarget[] = [];
        const problems: string[] = [];

        for (const file of files) {
            try {
                const target: Target = await TargetRegistry.readTarget(context, file);

                candidates.push({
                    item: target,
                    entry: {
                        id: target.id,
                        name: target.name,
                        source: file,
                    },
                });
            }
            catch (error) {
                const rawProblem: string = error instanceof Error ? error.message : String(error);
                const summary: BrokenFileSummary = await inspectBrokenFileModule.inspectBrokenFile(file, "target");

                problems.push(`targets: ${rawProblem}`);
                broken.push({
                    id: summary.id,
                    name: summary.name,
                    file,
                    type: summary.type,
                    workDirectory: summary.workDirectory,
                    tags: Target.normalizeTags(summary.tags),
                    problem: inspectBrokenFileModule.describeEntityProblem(file, error),
                });
            }
        }

        const partition: IdentityPartition<Target> = checkIdentitiesModule.partitionIdentities("Target", candidates);

        for (const conflictProblem of partition.problems) {
            problems.push(`targets: ${conflictProblem}`);
        }

        for (const conflict of partition.conflicts) {
            broken.push({
                id: conflict.item.id,
                name: conflict.item.name,
                file: conflict.entry.source,
                type: conflict.item.type,
                workDirectory: conflict.item.workDirectory,
                tags: [...conflict.item.tags],
                problem: conflict.problem,
            });
        }

        broken.sort((left, right) => left.name.localeCompare(right.name));

        const registry: TargetRegistry = new TargetRegistry(
            partition.valid.map((validItem) => validItem.item),
            new ConfigSources(partition.valid.map((validItem) => validItem.entry)),
        );
        const result: TargetRegistryReading = {
            registry,
            broken,
            problems,
        };

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // reads a target file and creates the target through the type of target that the file names; a problem with the
    // type or its configuration is reported with the name of the file
    private static async readTarget<TSubject>(
        context: AutomationContext<TSubject>,
        file: string,
    ): Promise<Target> {
        let result: Target;
        const targetJson: TargetJsonType = await readJsonFileModule.readJsonFile(
            file,
            TargetJsonSchema,
        );

        try {
            const type: TargetType<unknown> = context.targetTypes.get(targetJson.type);

            result = type.createFromJson(targetJson);
        }
        catch (error) {
            const reason: string = error instanceof Error ? error.message : String(error);

            throw new ConfigError("invalid", `${file}: ${reason}`);
        }

        return result;
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // every target, sorted by name
    private readonly targets: Target[];
    // the files that the things were read from
    public readonly sources: ConfigSources;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(targets: Target[], sources: ConfigSources = new ConfigSources()) {
        this.targets = [...targets].sort((a, b) => a.name.localeCompare(b.name));
        this.sources = sources;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // every target, sorted by name
    public all(): Target[] {
        return [...this.targets];
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasByName(targetName: string): boolean {
        return this.targets.some((target) => target.name === targetName);
    }

    // -----------------------------------------------------------------------------------------------------------------
    public hasById(targetId: string): boolean {
        return this.targets.some((target) => target.id === targetId);
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the target with the given name, which is how config files refer to a target; a name that no target has fails,
    // listing the targets there are
    public getByName(targetName: string): Target {
        const result: Target | undefined = this.targets.find((item) => item.name === targetName);

        if (result === undefined) {
            throw new ConfigError("missing", `Unknown target "${targetName}". Known targets: ${this.describeNames()}.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the target with the given id, which is how records refer to a target; an id that no target has fails, listing the
    // targets there are
    public getById(targetId: string): Target {
        const result: Target | undefined = this.targets.find((item) => item.id === targetId);

        if (result === undefined) {
            throw new ConfigError("missing", `Unknown target id "${targetId}". Known targets: ${this.describeAll()}.`);
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the targets, for error messages about a name
    public describeNames(): string {
        return this.targets.map((target) => target.name).join(", ") || "none";
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the targets as name (id), for error messages about an id
    public describeAll(): string {
        return this.targets.map((target) => `${target.name} (${target.id})`).join(", ") || "none";
    }
}
