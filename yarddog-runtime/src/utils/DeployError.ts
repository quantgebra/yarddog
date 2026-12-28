// =====================================================================================================================
// why a request to make a release or a deployment was refused: it was not right, it names something that is not there,
// the person may not do it, it clashes with what exists, or the configuration or the pipeline does not allow it
export type DeployErrorReason = "invalid_request" | "not_found" | "forbidden" | "conflict" | "refused";

// =====================================================================================================================
// a refusal that the person who asked can be told about, with the message to tell them, as opposed to a failure of the
// server. A conflict names the thing that it clashes with, so that a page can lead to it.
export class DeployError extends Error {

    // =================================================================================================================
    // CLASS
    // =================================================================================================================

    // =================================================================================================================
    // INSTANCE
    // =================================================================================================================
    // what kind of refusal it is
    public readonly reason: DeployErrorReason;
    // the id of the release that a conflict is with, null otherwise
    public readonly relatedId: string | null;

    // -----------------------------------------------------------------------------------------------------------------
    constructor(reason: DeployErrorReason, message: string, relatedId: string | null = null) {
        super(message);
        this.reason = reason;
        this.relatedId = relatedId;
    }
}
