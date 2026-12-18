import * as z from "zod";
import { SshTarget } from "@quantgebra/yarddog-config/automation/config/SshTarget.ts";
import type { Target, TargetJsonType } from "@quantgebra/yarddog-config/automation/config/Target.ts";
import { TargetType } from "@quantgebra/yarddog-config/automation/config/TargetType.ts";

// =====================================================================================================================
// the instance configuration of an ssh target: who to log in as, where (host and port), and the credential to log in
// with, which is the name of a key that the server made and keeps and, when it is left out, the key named "default".
// The target never depends on the ssh settings of the machine that the server runs on, and a key is not part of the
// configuration: only its name is.
const SshTargetConfigSchema = z.strictObject({
    user: z.string().trim().min(1),
    host: z.string().trim().min(1),
    port: z.number().int().min(1).max(65535).default(22),
    credential: z.string().trim().regex(
        SshTarget.CREDENTIAL_NAME_REGEXP,
        "lower case letters, digits and dashes",
    ).optional(),
});

type SshTargetConfig = z.infer<typeof SshTargetConfigSchema>;

// =====================================================================================================================
// the ssh type of target: another machine reached over ssh
export class SshTargetType extends TargetType<SshTargetConfig> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    public readonly name: string = SshTarget.TYPE;
    // shape of the target's instance configuration
    public readonly configSchema: z.ZodType<SshTargetConfig> = SshTargetConfigSchema;

    // -----------------------------------------------------------------------------------------------------------------
    protected create(targetJson: TargetJsonType, config: SshTargetConfig): Target {
        return new SshTarget(targetJson, config.user, config.host, config.port, config.credential ?? null);
    }
}
