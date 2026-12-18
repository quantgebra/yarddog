import type { Environment } from "@quantgebra/yarddog-config/deploy/config/Environment.ts";
import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// whether the secrets that an environment and its targets give to steps are there: the variables of an environment and
// of a target can name secrets that the server keeps and an administrator enters. A deployment is refused before it is
// queued when one that its steps would be given has not been added, with what to do about it, and not left to fail
// when the step is about to run.
export interface SecretReadiness {

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps the environment and the targets from being given their variables now, one sentence for each secret
    // that is not there, written for the person who asked; empty when nothing does
    secretProblemsOf(environment: Environment, targets: readonly Target[]): string[];
}
