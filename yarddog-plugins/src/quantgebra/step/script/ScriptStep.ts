import * as path from "node:path";
import { Command } from "@quantgebra/yarddog-config/automation/config/Command.ts";
import { Step } from "@quantgebra/yarddog-config/automation/config/Step.ts";
import type { StepOwner } from "@quantgebra/yarddog-config/automation/config/Step.ts";

// =====================================================================================================================
// runs a bash script file on the target
export class ScriptStep<TSubject> extends Step<TSubject> {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // path of the script file on the machine running the server
    private scriptPath: string;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(name: string, owner: StepOwner, scriptPath: string) {
        super(name, owner);
        this.scriptPath = scriptPath;
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the script, and when it sits in a folder of its own, everything in that folder, since a script uses the files
    // beside it (a script that is beside the process file is only itself, as the folder holds other things too)
    public override files(): string[] {
        let result: string[] = [this.scriptPath];
        const folder: string = path.dirname(this.scriptPath);

        if (folder !== path.dirname(this.owner.path)) {
            result = [folder];
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public command(_subject: TSubject): Command {
        return new Command(
            "bash",
            [this.scriptPath],
            {},
        );
    }
}
