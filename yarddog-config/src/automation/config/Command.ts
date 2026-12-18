import * as path from "node:path";
import { ConfigError } from "@quantgebra/yarddog-config/ConfigError.ts";

// =====================================================================================================================
// a file or folder of the server's machine that is put into the run's folder on the target before the command starts
export type CommandUpload = {
    // absolute path of the file or folder on the server's machine
    source: string;
    // where it goes, relative to the run's folder on the target; whatever is there already is replaced
    destination: string;
};

// =====================================================================================================================
// a program to run on a target
export class Command {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // program to start, such as "node" or "bash"
    public executable: string;
    // arguments passed to the program, such as ["script.sh"]
    public args: string[];
    // environment variables to set for the program
    public env: Record<string, string>;
    // the names of the variables in env whose values are secrets, which are never shown in a log
    public secrets: string[];
    // files and folders that the executor of the target puts into the run's folder before the program starts
    public uploads: CommandUpload[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(
        executable: string,
        args: string[],
        env: Record<string, string>,
        secrets: string[] = [],
        uploads: CommandUpload[] = [],
    ) {
        for (const upload of uploads) {
            checkUpload(upload);
        }

        this.executable = executable;
        this.args = args;
        this.env = env;
        this.secrets = secrets;
        this.uploads = uploads;
    }
}

// =====================================================================================================================
// an upload comes from an absolute path and stays inside the run's folder, so that it can never replace anything else
// on the target
function checkUpload(upload: CommandUpload): void {
    if (!path.isAbsolute(upload.source)) {
        throw new ConfigError("invalid", `An upload must come from an absolute path, not "${upload.source}".`);
    }

    // a path of plain names separated by "/", which also rules out an absolute path; a backslash would be a separator
    // on one machine and part of a name on another
    const segments: string[] = upload.destination.split("/");
    const hasBackslash: boolean = upload.destination.includes("\\");
    const isPlainPath: boolean = segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");

    if (hasBackslash || !isPlainPath) {
        throw new ConfigError(
            "invalid",
            `An upload must go to a path inside the run's folder, not "${upload.destination}".`,
        );
    }
}
