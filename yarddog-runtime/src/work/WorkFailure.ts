// =====================================================================================================================
// why a piece of work failed, with the further lines that say what was wrong, such as each problem of a configuration
// that a change would make; the worker keeps both with the item. Any other error that a handler throws is kept by its
// message alone.
export class WorkFailure extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what was wrong, a line each
    public readonly details: string[];

    // -----------------------------------------------------------------------------------------------------------------
    constructor(message: string, details: string[]) {
        super(message);
        this.name = "WorkFailure";
        this.details = details;
    }
}
