// =====================================================================================================================
// the name of a run's folder, which must be a single folder name so that it stays inside the work directory of the
// target; a name that is not one fails, naming the target
export function check(targetName: string, runDirectory: string): string {
    const isSingleName: boolean = !/[\\/]/.test(runDirectory) && runDirectory !== "." && runDirectory !== "..";

    if (runDirectory === "" || !isSingleName) {
        throw new Error(`Target ${targetName}: "${runDirectory}" is not a folder name for a run.`);
    }

    return runDirectory;
}
