import type { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// whether a target can be reached now, as far as the server can tell without trying: whatever a target needs that is
// not part of the configuration but is kept by the server, such as the key it logs in with and the trust in its
// machine. A deployment to an environment is refused before it is queued when a target that its steps use is not ready,
// with what to do about it, and not left to fail halfway through a step.
export interface TargetReadiness {

    // -----------------------------------------------------------------------------------------------------------------
    // what keeps the target from being used now, written for the person who asked; null when nothing does, or when
    // there is nothing to check for this kind of target
    problemOf(target: Target): Promise<string | null>;
}
