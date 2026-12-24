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
    private readonly scriptPath: string;
    // non-secret literal environment parameters configured on this step instance
    private readonly env: Readonly<Record<string, string>>;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        name: string,
        owner: StepOwner,
        scriptPath: string,
        env: Readonly<Record<string, string>> = {},
    ) {
        super(name, owner);
        this.scriptPath = scriptPath;
        this.env = { ...env };
    }

    // -----------------------------------------------------------------------------------------------------------------
    // the script, and when it sits in a dedicated folder inside the config repository, everything in that folder, since
    // a script uses the files beside it (a script beside the process file or at the config repository root is only
    // itself, as that folder holds other things too)
    public override files(): string[] {
        let result: string[] = [this.scriptPath];
        const processDirectory: string = path.dirname(this.owner.path);
        const boundaryRoot: string = path.resolve(this.owner.rootDirectory ?? processDirectory);
        const folder: string = path.dirname(this.scriptPath);
        const relativeFolder: string = path.relative(boundaryRoot, folder);
        const isOutsideBoundary: boolean = relativeFolder.startsWith("..") || path.isAbsolute(relativeFolder);
        const isInsideBoundarySubfolder: boolean = relativeFolder !== "" && !isOutsideBoundary;
        const isDedicatedStepFolder: boolean = folder !== processDirectory && isInsideBoundarySubfolder;

        if (isDedicatedStepFolder) {
            result = [folder];
        }

        return result;
    }

    // -----------------------------------------------------------------------------------------------------------------
    public command(_subject: TSubject): Command {
        return new Command(
            "bash",
            [this.scriptPath],
            { ...this.env },
        );
    }
}
