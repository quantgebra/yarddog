import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";
import { LocalTargetType } from "@quantgebra/yarddog-config/automation/config/LocalTargetType.ts";
import { SshTargetType } from "@quantgebra/yarddog-config/automation/config/SshTargetType.ts";
import type { TargetType } from "@quantgebra/yarddog-config/automation/config/TargetType.ts";

// =====================================================================================================================
// the kinds of target that target files can name with their "type": the ones that the program has, which are local and
// ssh. Another kind is another class here and an executor in the runtime.
export class TargetTypes {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // -----------------------------------------------------------------------------------------------------------------
    // the types that the program has
    public static builtIn(): TargetTypes {
        return new TargetTypes([new LocalTargetType(), new SshTargetType()]);
    }

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the types, by name
    private readonly types: Map<string, TargetType<unknown>>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(types: TargetType<unknown>[]) {
        this.types = new Map(types.map((type) => [type.name, type]));
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the names of the types, in order
    public names(): string[] {
        return [...this.types.keys()].sort();
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the type with the name; a name that no type has fails, listing the types there are
    public get(name: string): TargetType<unknown> {
        const result: TargetType<unknown> | undefined = this.types.get(name);

        if (result === undefined) {
            throw new ConfigError("missing", `Unknown target type "${name}". Known types: ${this.names().join(", ")}.`);
        }

        return result;
    }
}
