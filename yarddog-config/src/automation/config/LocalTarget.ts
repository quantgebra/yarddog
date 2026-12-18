import { Target } from "@quantgebra/yarddog-config/automation/config/Target.ts";

// =====================================================================================================================
// a folder on the machine that the server runs on, which commands are run in as child processes. It is only what the
// target file says; the runtime has the executor that runs commands on it.
export class LocalTarget extends Target {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================
    // the name that target files give as their "type"
    public static readonly TYPE: string = "local";

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================

    // -----------------------------------------------------------------------------------------------------------------
    public resourceId(): string {
        return "local";
    }
}
