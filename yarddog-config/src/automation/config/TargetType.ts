import * as z from "zod";
import * as parseConfigModule from "@quantgebra/yarddog-config/utils/parseConfig.ts";
import type { Target, TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// one kind of target that a target file can name with its "type": what its own configuration looks like, and how a
// target of it is made from a file. It is only about reading: how commands are run on a target of the kind is up to the
// runtime, which has an executor for each type.
export abstract class TargetType<TConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // the name that target files give as their "type"
    public abstract readonly name: string;
    // shape of the target's "instance" configuration
    public abstract readonly configSchema: z.ZodType<TConfig>;

    // -----------------------------------------------------------------------------------------------------------------
    protected abstract create(targetJson: TargetJsonType, config: TConfig): Target;

    // -----------------------------------------------------------------------------------------------------------------
    // validates the target's instance configuration against the schema, then creates the target from it
    public createFromJson(targetJson: TargetJsonType): Target {
        const config: TConfig = parseConfigModule.parseConfig(
            this.configSchema,
            targetJson.instance ?? {},
            `Target "${targetJson.name}" (type ${targetJson.type})`,
        );

        return this.create(targetJson, config);
    }
}
