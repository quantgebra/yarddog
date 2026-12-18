import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { ConfigSources } from "@quantgebra/yarddog-config/utils/ConfigSources.ts";
import type { AutomationContext } from "@quantgebra/yarddog-config/automation/config/AutomationContext.ts";
import * as checkIdentitiesModule from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import type { IdentifiedEntry } from "@quantgebra/yarddog-config/utils/checkIdentities.ts";
import * as readJsonFileModule from "@quantgebra/yarddog-config/utils/readJsonFile.ts";
import { Target, TargetJsonSchema } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import type { TargetType } from "@quantgebra/yarddog-config/automation/config/TargetType.ts";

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
