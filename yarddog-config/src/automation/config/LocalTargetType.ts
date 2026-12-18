import * as z from "zod";
import { LocalTarget } from "@quantgebra/yarddog-config/automation/config/LocalTarget.ts";
import type { Target, TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { TargetType } from "@quantgebra/yarddog-config/automation/config/TargetType.ts";

// =====================================================================================================================
// the instance configuration of a local target, which has nothing to configure: the work directory is a setting of
// every target
const LocalTargetConfigSchema = z.strictObject({});

type LocalTargetConfig = z.infer<typeof LocalTargetConfigSchema>;

// =====================================================================================================================
// the local type of target: a folder on the machine running the server
export class LocalTargetType extends TargetType<LocalTargetConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    public readonly name: string = LocalTarget.TYPE;
    // shape of the target's instance configuration
    public readonly configSchema: z.ZodType<LocalTargetConfig> = LocalTargetConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(targetJson: TargetJsonType, _config: LocalTargetConfig): Target {
        return new LocalTarget(targetJson);
    }
}
