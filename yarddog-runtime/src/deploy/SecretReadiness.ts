import type { Process } from "@quantgebra/workdog-config/automation/process.js";
import type { Target } from "@quantgebra/workdog-config/targets/target.js";
import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";

// =====================================================================================================================
// whether the secrets that an environment, its targets, and a process's steps or external action repositories require
// are present in the server's credential store
export interface SecretReadiness {

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps the environment, targets, and process steps from being given their secrets now, one sentence for each
    // missing or wrong-kind secret; empty when nothing does
    secretProblemsOf(
        environment: Environment,
        targets: readonly Target[],
        process?: Process<unknown> | undefined,
    ): string[];
}
